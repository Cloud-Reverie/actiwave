//! .awpkg v1 读取与 `awpkg` 协议响应(含 HTTP Range)。
//!
//! 内容包有两种存放方式:磁盘上的目录(电脑端单作品、移动端作品库下载的作品),
//! 或安卓单作品安装包里的 assets/content/(ADR-099,直接从安装包里读,不解压到磁盘)。

use std::fs::File;
use std::io::{Read, Seek, SeekFrom};
use std::path::{Component, Path, PathBuf};

use percent_encoding::percent_decode_str;
use serde::{Deserialize, Serialize};
use tauri::http::{header, Request, Response, StatusCode};

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ManifestFile {
    pub key: String,
    pub path: String,
    pub size: u64,
    pub sha256: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Manifest {
    pub format: String,
    pub schema_version: u32,
    pub project_id: String,
    pub version: u64,
    pub title: String,
    pub files: Vec<ManifestFile>,
}

/// 一部作品的内容包(含 manifest.json / bundle.json / data/)放在哪
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Content {
    Dir(PathBuf),
    /// 安卓安装包里的 assets/content/
    #[cfg(target_os = "android")]
    Apk,
}

/// 内容包里的一个文件:从 file 的 start 处开始的 len 字节(安装包里的文件是整个 APK 的一段)
pub struct Entry {
    file: File,
    start: u64,
    len: u64,
}

impl Content {
    pub fn open(&self, rel: &Path) -> std::io::Result<Entry> {
        match self {
            Content::Dir(dir) => {
                let file = File::open(dir.join(rel))?;
                let len = file.metadata()?.len();
                Ok(Entry { file, start: 0, len })
            }
            #[cfg(target_os = "android")]
            Content::Apk => crate::apk::open(rel).map(|(file, start, len)| Entry { file, start, len }),
        }
    }

    pub fn read_text(&self, name: &str) -> Result<String, String> {
        let mut entry = self.open(Path::new(name)).map_err(|e| e.to_string())?;
        String::from_utf8(entry.read(0, entry.len).map_err(|e| e.to_string())?).map_err(|e| e.to_string())
    }

    pub fn manifest(&self) -> Result<Manifest, String> {
        serde_json::from_str(&self.read_text("manifest.json")?).map_err(|e| e.to_string())
    }
}

impl Entry {
    /// 读文件内 [from, from + size) 这一段
    fn read(&mut self, from: u64, size: u64) -> std::io::Result<Vec<u8>> {
        let mut buf = vec![0u8; size as usize];
        self.file.seek(SeekFrom::Start(self.start + from))?;
        self.file.read_exact(&mut buf)?;
        Ok(buf)
    }
}

/// 单次响应的最大字节数:视频按 Range 分段取,避免一次读进整个大文件
const MAX_CHUNK: u64 = 4 * 1024 * 1024;

fn mime_of(path: &Path) -> &'static str {
    match path.extension().and_then(|e| e.to_str()).map(|e| e.to_ascii_lowercase()).as_deref() {
        Some("mp4" | "m4v") => "video/mp4",
        Some("webm") => "video/webm",
        Some("jpg" | "jpeg") => "image/jpeg",
        Some("png") => "image/png",
        Some("webp") => "image/webp",
        Some("mp3") => "audio/mpeg",
        Some("m4a" | "aac") => "audio/aac",
        Some("ogg") => "audio/ogg",
        Some("wav") => "audio/wav",
        Some("json") => "application/json",
        Some("woff2") => "font/woff2",
        _ => "application/octet-stream",
    }
}

/// 协议地址 → 内容包内文件。各平台形态:
///   macOS/iOS/Linux: awpkg://localhost/<编码后的 key>
///   Windows/Android: http://awpkg.localhost/<编码后的 key>
/// 两者路径部分都是 "/<编码后的 key>";拒绝 .. 等越界路径。
fn resolve(uri_path: &str) -> Option<PathBuf> {
    let key = percent_decode_str(uri_path.trim_start_matches('/')).decode_utf8().ok()?;
    let rel = Path::new(key.as_ref());
    if rel.components().any(|c| !matches!(c, Component::Normal(_))) {
        return None;
    }
    Some(Path::new("data").join(rel))
}

fn plain(status: StatusCode, msg: &str) -> Response<Vec<u8>> {
    Response::builder()
        .status(status)
        .header(header::CONTENT_TYPE, "text/plain; charset=utf-8")
        .header(header::ACCESS_CONTROL_ALLOW_ORIGIN, "*")
        .body(msg.as_bytes().to_vec())
        .unwrap()
}

/// 解析单段 Range:bytes=a-b / bytes=a- / bytes=-n
fn parse_range(value: &str, len: u64) -> Option<(u64, u64)> {
    let spec = value.strip_prefix("bytes=")?;
    if spec.contains(',') {
        return None;
    }
    let (a, b) = spec.split_once('-')?;
    let (start, end) = if a.is_empty() {
        let n: u64 = b.parse().ok()?;
        (len.saturating_sub(n), len.checked_sub(1)?)
    } else {
        let s: u64 = a.parse().ok()?;
        let e = if b.is_empty() { len.checked_sub(1)? } else { b.parse::<u64>().ok()?.min(len.checked_sub(1)?) };
        (s, e)
    };
    (start <= end && start < len).then_some((start, end))
}

pub fn serve(content: Option<&Content>, request: &Request<Vec<u8>>) -> Response<Vec<u8>> {
    let Some(content) = content else { return plain(StatusCode::NOT_FOUND, "no work opened") };
    let Some(path) = resolve(request.uri().path()) else {
        return plain(StatusCode::BAD_REQUEST, "bad path");
    };
    let Ok(mut entry) = content.open(&path) else { return plain(StatusCode::NOT_FOUND, "not found") };
    let len = entry.len;
    let mime = mime_of(&path);

    let range = request.headers().get(header::RANGE).and_then(|v| v.to_str().ok());
    let (status, start, end) = match range {
        Some(r) => match parse_range(r, len) {
            Some((s, e)) => (StatusCode::PARTIAL_CONTENT, s, e.min(s + MAX_CHUNK - 1)),
            None => {
                return Response::builder()
                    .status(StatusCode::RANGE_NOT_SATISFIABLE)
                    .header(header::CONTENT_RANGE, format!("bytes */{len}"))
                    .body(Vec::new())
                    .unwrap()
            }
        },
        // 无 Range:小文件整读;视频也整读(WebKit 首次会带 Range,这里只是兜底)
        None => (StatusCode::OK, 0, len.saturating_sub(1)),
    };

    let Ok(buf) = entry.read(start, if len == 0 { 0 } else { end - start + 1 }) else {
        return plain(StatusCode::INTERNAL_SERVER_ERROR, "read failed");
    };
    let mut builder = Response::builder()
        .status(status)
        .header(header::CONTENT_TYPE, mime)
        .header(header::ACCEPT_RANGES, "bytes")
        .header(header::CONTENT_LENGTH, buf.len().to_string())
        .header(header::ACCESS_CONTROL_ALLOW_ORIGIN, "*")
        .header(header::CACHE_CONTROL, "max-age=31536000, immutable");
    if status == StatusCode::PARTIAL_CONTENT {
        builder = builder.header(header::CONTENT_RANGE, format!("bytes {start}-{end}/{len}"));
    }
    builder.body(buf).unwrap()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn ranges() {
        assert_eq!(parse_range("bytes=0-1", 10), Some((0, 1)));
        assert_eq!(parse_range("bytes=5-", 10), Some((5, 9)));
        assert_eq!(parse_range("bytes=-3", 10), Some((7, 9)));
        assert_eq!(parse_range("bytes=0-100", 10), Some((0, 9)));
        assert_eq!(parse_range("bytes=10-", 10), None);
        assert_eq!(parse_range("bytes=0-1,3-4", 10), None);
    }

    #[test]
    fn rejects_traversal() {
        assert!(resolve("/..%2Fetc%2Fpasswd").is_none());
        assert!(resolve("/%2Fabs").is_none());
        assert_eq!(resolve("/p%2Fa.mp4").unwrap(), Path::new("data/p/a.mp4"));
    }

    /// 安装包里的文件是一个大文件中的一段:读的时候要从那一段的起点算,不能读到别的文件里去
    #[test]
    fn reads_a_slice_of_a_larger_file() {
        let path = std::env::temp_dir().join(format!("awpkg-slice-{}", std::process::id()));
        std::fs::write(&path, b"HEADhello worldTAIL").unwrap();
        let mut entry = Entry { file: File::open(&path).unwrap(), start: 4, len: 11 };
        assert_eq!(entry.read(0, 11).unwrap(), b"hello world");
        assert_eq!(entry.read(6, 5).unwrap(), b"world");
        std::fs::remove_file(&path).unwrap();
    }

    #[test]
    fn serves_ranges_from_a_directory() {
        let dir = std::env::temp_dir().join(format!("awpkg-dir-{}", std::process::id()));
        std::fs::create_dir_all(dir.join("data/p")).unwrap();
        std::fs::write(dir.join("data/p/a.mp4"), b"0123456789").unwrap();
        let content = Content::Dir(dir.clone());
        let get = |range: Option<&str>| {
            let mut req = Request::builder().uri("http://awpkg.localhost/p%2Fa.mp4");
            if let Some(r) = range {
                req = req.header(header::RANGE, r);
            }
            serve(Some(&content), &req.body(Vec::new()).unwrap())
        };
        assert_eq!(get(None).body(), b"0123456789");
        let part = get(Some("bytes=2-4"));
        assert_eq!(part.status(), StatusCode::PARTIAL_CONTENT);
        assert_eq!(part.body(), b"234");
        assert_eq!(part.headers()[header::CONTENT_RANGE], "bytes 2-4/10");
        std::fs::remove_dir_all(&dir).unwrap();
    }
}

//! 作品库模式(移动端一个 App,ADR-047 / ADR-049):下载作品为 .awpkg 目录、离线打开。
//!
//! 下载流程:取发布清单(manifest:每个文件的大小与 SHA-256)→ 取同版本 bundle
//! → 逐个文件流式落盘并校验 → bundle 内地址改写为 awpkg://{key} → 写 manifest → 原子替换 content/。
//! 断点续传:未完成的下载保留在 content.partial/,已校验通过的文件下次直接跳过;单个文件先写 .part 再改名。
//! 列表、详情、登录等普通接口由前端直接调用站点 API(服务端已放行 App 来源的 CORS)。

use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Instant;

use futures_util::StreamExt;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use sha2::{Digest, Sha256};
use tauri::{AppHandle, Emitter, Manager, State};
use tokio::io::{AsyncReadExt, AsyncWriteExt};

use crate::awpkg::{Content, Manifest, ManifestFile};
use crate::CurrentContent;

const FILES_PREFIX: &str = "/api/files/";

/** 进行中的下载:id → 取消标志 */
#[derive(Default)]
pub struct Downloads(pub Mutex<HashMap<String, Arc<AtomicBool>>>);

fn works_dir(app: &AppHandle) -> Result<PathBuf, String> {
    let dir = app.path().app_data_dir().map_err(|e| e.to_string())?.join("works");
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    Ok(dir)
}

fn valid_id(id: &str) -> bool {
    !id.is_empty() && id.len() <= 64 && id.chars().all(|c| c.is_ascii_alphanumeric() || c == '-')
}

fn safe_key(key: &str) -> bool {
    !key.is_empty() && Path::new(key).components().all(|c| matches!(c, std::path::Component::Normal(_)))
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LocalWork {
    id: String,
    title: String,
    version: u64,
    bytes: u64,
    files: usize,
}

#[tauri::command]
pub fn list_local(app: AppHandle) -> Result<Vec<LocalWork>, String> {
    let mut out = Vec::new();
    for entry in std::fs::read_dir(works_dir(&app)?).map_err(|e| e.to_string())?.flatten() {
        let content = entry.path().join("content");
        if let Ok(m) = Content::Dir(content).manifest() {
            out.push(LocalWork {
                id: entry.file_name().to_string_lossy().into_owned(),
                title: m.title,
                version: m.version,
                bytes: m.files.iter().map(|f| f.size).sum(),
                files: m.files.len(),
            });
        }
    }
    Ok(out)
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct Progress {
    id: String,
    done: usize,
    total: usize,
    bytes: u64,
    total_bytes: u64,
}

/** 服务端清单(GET /api/works/{id}/versions/{v}/manifest) */
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct RemoteManifest {
    version: u64,
    title: String,
    total_bytes: u64,
    files: Vec<RemoteFile>,
    entitlement: Entitlement,
}

#[derive(Deserialize)]
struct RemoteFile {
    key: String,
    url: String,
    size: Option<u64>,
    sha256: Option<String>,
}

#[derive(Deserialize)]
struct Entitlement {
    mode: String,
}

fn rewrite(v: Value) -> Value {
    match v {
        Value::String(s) if s.starts_with(FILES_PREFIX) => Value::String(format!("awpkg://{}", &s[FILES_PREFIX.len()..])),
        Value::Array(a) => Value::Array(a.into_iter().map(rewrite).collect()),
        Value::Object(o) => Value::Object(o.into_iter().map(|(k, x)| (k, rewrite(x))).collect()),
        other => other,
    }
}

async fn sha256_of(path: &Path) -> Result<(u64, String), String> {
    let mut file = tokio::fs::File::open(path).await.map_err(|e| e.to_string())?;
    let mut hasher = Sha256::new();
    let mut buf = vec![0u8; 256 * 1024];
    let mut size = 0u64;
    loop {
        let n = file.read(&mut buf).await.map_err(|e| e.to_string())?;
        if n == 0 {
            break;
        }
        hasher.update(&buf[..n]);
        size += n as u64;
    }
    Ok((size, hex::encode(hasher.finalize())))
}

/** 已存在且与清单一致(大小 + 摘要)的文件可直接复用 */
async fn already_ok(path: &Path, f: &RemoteFile) -> Option<(u64, String)> {
    let meta = tokio::fs::metadata(path).await.ok()?;
    if f.size.is_some_and(|s| s != meta.len()) {
        return None;
    }
    let (size, sha) = sha256_of(path).await.ok()?;
    match &f.sha256 {
        Some(expected) if expected != &sha => None,
        _ => Some((size, sha)),
    }
}

struct Ticker<'a> {
    app: &'a AppHandle,
    id: &'a str,
    total: usize,
    total_bytes: u64,
    last: Instant,
}

impl Ticker<'_> {
    fn emit(&mut self, done: usize, bytes: u64, force: bool) {
        if force || self.last.elapsed().as_millis() >= 200 {
            self.last = Instant::now();
            let _ = self.app.emit(
                "download-progress",
                Progress { id: self.id.to_owned(), done, total: self.total, bytes, total_bytes: self.total_bytes },
            );
        }
    }
}

#[tauri::command]
pub async fn download_work(app: AppHandle, downloads: State<'_, Downloads>, site: String, id: String) -> Result<LocalWork, String> {
    if !valid_id(&id) {
        return Err("非法作品 id".into());
    }
    let cancel = Arc::new(AtomicBool::new(false));
    {
        let mut map = downloads.0.lock().unwrap();
        if map.contains_key(&id) {
            return Err("该作品正在下载".into());
        }
        map.insert(id.clone(), cancel.clone());
    }
    let result = run_download(&app, &site, &id, &cancel).await;
    downloads.0.lock().unwrap().remove(&id);
    result
}

#[tauri::command]
pub fn cancel_download(downloads: State<Downloads>, id: String) {
    if let Some(flag) = downloads.0.lock().unwrap().get(&id) {
        flag.store(true, Ordering::Relaxed);
    }
}

async fn run_download(app: &AppHandle, site: &str, id: &str, cancel: &AtomicBool) -> Result<LocalWork, String> {
    let root = works_dir(app)?.join(id);
    let partial = root.join("content.partial");
    tokio::fs::create_dir_all(&partial).await.map_err(|e| e.to_string())?;

    let client = reqwest::Client::new();
    let get_json = |url: String| {
        let client = client.clone();
        async move {
            client.get(url).send().await.map_err(|e| e.to_string())?
                .error_for_status().map_err(|e| e.to_string())?
                .json::<Value>().await.map_err(|e| e.to_string())
        }
    };
    let remote: RemoteManifest = serde_json::from_value(get_json(format!("{site}/api/works/{id}/versions/latest/manifest")).await?)
        .map_err(|e| format!("清单格式错误: {e}"))?;
    if remote.entitlement.mode != "full" {
        // 权益协议预留(ADR-049):试玩段下发尚未实现
        return Err("该作品需要购买后才能完整下载".into());
    }
    let envelope = get_json(format!("{site}/api/works/{id}/versions/{}/bundle", remote.version)).await?;
    let bundle = envelope.get("bundle").cloned().ok_or("响应缺少 bundle")?;

    let total = remote.files.len();
    let mut ticker = Ticker { app, id, total, total_bytes: remote.total_bytes, last: Instant::now() };
    let mut files = Vec::with_capacity(total);
    let mut bytes = 0u64;
    for (i, f) in remote.files.iter().enumerate() {
        if cancel.load(Ordering::Relaxed) {
            return Err("已取消".into());
        }
        if !safe_key(&f.key) {
            return Err(format!("非法文件 key: {}", f.key));
        }
        let rel = format!("data/{}", f.key);
        let dest = partial.join(&rel);
        let (size, sha256) = match already_ok(&dest, f).await {
            Some(ok) => {
                bytes += ok.0;
                ok
            }
            None => {
                if let Some(parent) = dest.parent() {
                    tokio::fs::create_dir_all(parent).await.map_err(|e| e.to_string())?;
                }
                let tmp = dest.with_extension("part");
                let resp = client.get(format!("{site}{}", f.url)).send().await.map_err(|e| e.to_string())?;
                if !resp.status().is_success() {
                    return Err(format!("下载失败 {}: HTTP {}", f.key, resp.status()));
                }
                let mut out = tokio::fs::File::create(&tmp).await.map_err(|e| e.to_string())?;
                let mut hasher = Sha256::new();
                let mut size = 0u64;
                let mut stream = resp.bytes_stream();
                while let Some(chunk) = stream.next().await {
                    if cancel.load(Ordering::Relaxed) {
                        let _ = tokio::fs::remove_file(&tmp).await;
                        return Err("已取消".into());
                    }
                    let chunk = chunk.map_err(|e| e.to_string())?;
                    hasher.update(&chunk);
                    size += chunk.len() as u64;
                    out.write_all(&chunk).await.map_err(|e| e.to_string())?;
                    ticker.emit(i, bytes + size, false);
                }
                out.flush().await.map_err(|e| e.to_string())?;
                drop(out);
                let sha = hex::encode(hasher.finalize());
                if f.sha256.as_ref().is_some_and(|expected| expected != &sha) || f.size.is_some_and(|s| s != size) {
                    let _ = tokio::fs::remove_file(&tmp).await;
                    return Err(format!("文件校验失败: {}", f.key));
                }
                tokio::fs::rename(&tmp, &dest).await.map_err(|e| e.to_string())?;
                bytes += size;
                (size, sha)
            }
        };
        files.push(ManifestFile { key: f.key.clone(), path: rel, size, sha256 });
        ticker.emit(i + 1, bytes, false);
    }

    let manifest = Manifest {
        format: "awpkg".into(),
        schema_version: 1,
        project_id: id.to_owned(),
        version: remote.version,
        title: remote.title.clone(),
        files,
    };
    let write = |name: &str, v: String| std::fs::write(partial.join(name), v).map_err(|e| e.to_string());
    write("bundle.json", serde_json::to_string(&rewrite(bundle)).map_err(|e| e.to_string())?)?;
    write("manifest.json", serde_json::to_string_pretty(&manifest).map_err(|e| e.to_string())?)?;

    let content = root.join("content");
    let _ = tokio::fs::remove_dir_all(&content).await;
    tokio::fs::rename(&partial, &content).await.map_err(|e| e.to_string())?;
    ticker.emit(total, bytes, true);
    Ok(LocalWork { id: id.to_owned(), title: remote.title, version: remote.version, bytes, files: total })
}

/** 删除已下载作品(含未完成的下载) */
#[tauri::command]
pub fn delete_work(app: AppHandle, current: State<CurrentContent>, id: String) -> Result<(), String> {
    if !valid_id(&id) {
        return Err("非法作品 id".into());
    }
    let root = works_dir(&app)?.join(&id);
    {
        let mut cur = current.0.lock().unwrap();
        if matches!(cur.as_ref(), Some(Content::Dir(p)) if p.starts_with(&root)) {
            *cur = None;
        }
    }
    match std::fs::remove_dir_all(&root) {
        Ok(()) => Ok(()),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(()),
        Err(e) => Err(e.to_string()),
    }
}

#[tauri::command]
pub fn open_work(app: AppHandle, current: State<CurrentContent>, id: String) -> Result<(), String> {
    if !valid_id(&id) {
        return Err("非法作品 id".into());
    }
    let content = Content::Dir(works_dir(&app)?.join(&id).join("content"));
    content.manifest()?;
    *current.0.lock().unwrap() = Some(content);
    Ok(())
}

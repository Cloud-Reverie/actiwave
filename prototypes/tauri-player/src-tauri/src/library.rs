//! 作品库模式(移动端一个 App):列出站点作品、下载为 .awpkg 目录、离线打开。
//!
//! 下载流程与 builder 组包一致:取发布 bundle → 扫描 /api/files/* → 逐个流式落盘并算 SHA-256
//! → bundle 内地址改写为 awpkg://{key} → 写 manifest。先写到 content.partial,完成后原子改名。
//! 原型限制:服务端尚无公开 manifest 接口,摘要为本地计算,未与服务端比对(正式版应校验)。

use std::path::{Path, PathBuf};

use futures_util::StreamExt;
use serde::Serialize;
use serde_json::Value;
use sha2::{Digest, Sha256};
use tauri::{AppHandle, Emitter, Manager, State};
use tokio::io::AsyncWriteExt;

use crate::awpkg::{read_manifest, Manifest, ManifestFile};
use crate::CurrentContent;

const FILES_PREFIX: &str = "/api/files/";

fn works_dir(app: &AppHandle) -> Result<PathBuf, String> {
    let dir = app.path().app_data_dir().map_err(|e| e.to_string())?.join("works");
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    Ok(dir)
}

fn valid_id(id: &str) -> bool {
    !id.is_empty() && id.len() <= 64 && id.chars().all(|c| c.is_ascii_alphanumeric() || c == '-')
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RemoteWork {
    id: String,
    title: String,
    cover_url: Option<String>,
    synopsis: Option<String>,
}

#[tauri::command]
pub async fn list_remote(site: String) -> Result<Vec<RemoteWork>, String> {
    let v: Value = reqwest::get(format!("{site}/api/works?limit=50"))
        .await
        .map_err(|e| e.to_string())?
        .json()
        .await
        .map_err(|e| e.to_string())?;
    let items = v.get("items").and_then(Value::as_array).cloned().unwrap_or_default();
    Ok(items
        .into_iter()
        .filter_map(|it| {
            let s = |k: &str| it.get(k).and_then(Value::as_str).map(str::to_owned);
            let cover = s("coverUrl").map(|u| if u.starts_with('/') { format!("{site}{u}") } else { u });
            Some(RemoteWork { id: s("id")?, title: s("title").unwrap_or_default(), cover_url: cover, synopsis: s("synopsis") })
        })
        .collect())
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
        if let Ok(m) = read_manifest(&content) {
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
}

fn collect_urls(v: &Value, out: &mut Vec<String>) {
    match v {
        Value::String(s) if s.starts_with(FILES_PREFIX) => {
            if !out.contains(s) {
                out.push(s.clone());
            }
        }
        Value::Array(a) => a.iter().for_each(|x| collect_urls(x, out)),
        Value::Object(o) => o.values().for_each(|x| collect_urls(x, out)),
        _ => {}
    }
}

fn rewrite(v: Value) -> Value {
    match v {
        Value::String(s) if s.starts_with(FILES_PREFIX) => Value::String(format!("awpkg://{}", &s[FILES_PREFIX.len()..])),
        Value::Array(a) => Value::Array(a.into_iter().map(rewrite).collect()),
        Value::Object(o) => Value::Object(o.into_iter().map(|(k, x)| (k, rewrite(x))).collect()),
        other => other,
    }
}

async fn fetch_to_file(client: &reqwest::Client, url: &str, dest: &Path) -> Result<(u64, String), String> {
    if let Some(parent) = dest.parent() {
        tokio::fs::create_dir_all(parent).await.map_err(|e| e.to_string())?;
    }
    let resp = client.get(url).send().await.map_err(|e| e.to_string())?;
    if !resp.status().is_success() {
        return Err(format!("{url}: HTTP {}", resp.status()));
    }
    let mut file = tokio::fs::File::create(dest).await.map_err(|e| e.to_string())?;
    let mut hasher = Sha256::new();
    let mut size = 0u64;
    let mut stream = resp.bytes_stream();
    while let Some(chunk) = stream.next().await {
        let chunk = chunk.map_err(|e| e.to_string())?;
        hasher.update(&chunk);
        size += chunk.len() as u64;
        file.write_all(&chunk).await.map_err(|e| e.to_string())?;
    }
    file.flush().await.map_err(|e| e.to_string())?;
    Ok((size, hex::encode(hasher.finalize())))
}

#[tauri::command]
pub async fn download_work(app: AppHandle, site: String, id: String) -> Result<LocalWork, String> {
    if !valid_id(&id) {
        return Err("非法作品 id".into());
    }
    let root = works_dir(&app)?.join(&id);
    let partial = root.join("content.partial");
    let _ = tokio::fs::remove_dir_all(&partial).await;
    tokio::fs::create_dir_all(&partial).await.map_err(|e| e.to_string())?;

    let client = reqwest::Client::new();
    let res: Value = client
        .get(format!("{site}/api/works/{id}/versions/latest/bundle"))
        .send()
        .await
        .map_err(|e| e.to_string())?
        .error_for_status()
        .map_err(|e| e.to_string())?
        .json()
        .await
        .map_err(|e| e.to_string())?;
    let version = res.get("version").and_then(Value::as_u64).unwrap_or(0);
    let bundle = res.get("bundle").cloned().ok_or("响应缺少 bundle")?;
    let title = bundle.pointer("/meta/title").and_then(Value::as_str).unwrap_or("").to_owned();

    let mut urls = Vec::new();
    collect_urls(&bundle, &mut urls);
    let total = urls.len();
    let mut files = Vec::with_capacity(total);
    let mut bytes = 0u64;
    for (i, url) in urls.iter().enumerate() {
        let key = &url[FILES_PREFIX.len()..];
        if Path::new(key).components().any(|c| !matches!(c, std::path::Component::Normal(_))) {
            return Err(format!("非法文件 key: {key}"));
        }
        let rel = format!("data/{key}");
        let (size, sha256) = fetch_to_file(&client, &format!("{site}{url}"), &partial.join(&rel)).await?;
        bytes += size;
        files.push(ManifestFile { key: key.to_owned(), path: rel, size, sha256 });
        let _ = app.emit("download-progress", Progress { id: id.clone(), done: i + 1, total, bytes });
    }

    let manifest = Manifest {
        format: "awpkg".into(),
        schema_version: 1,
        project_id: id.clone(),
        version,
        title: title.clone(),
        files,
    };
    let write = |name: &str, v: String| std::fs::write(partial.join(name), v).map_err(|e| e.to_string());
    write("bundle.json", serde_json::to_string(&rewrite(bundle)).map_err(|e| e.to_string())?)?;
    write("manifest.json", serde_json::to_string_pretty(&manifest).map_err(|e| e.to_string())?)?;

    let content = root.join("content");
    let _ = tokio::fs::remove_dir_all(&content).await;
    tokio::fs::rename(&partial, &content).await.map_err(|e| e.to_string())?;
    Ok(LocalWork { id, title, version, bytes, files: total })
}

#[tauri::command]
pub fn open_work(app: AppHandle, current: State<CurrentContent>, id: String) -> Result<(), String> {
    if !valid_id(&id) {
        return Err("非法作品 id".into());
    }
    let dir = works_dir(&app)?.join(&id).join("content");
    read_manifest(&dir)?;
    *current.0.lock().unwrap() = Some(dir);
    Ok(())
}

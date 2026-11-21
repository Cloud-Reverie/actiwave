//! ActiWave Tauri 2 播放器原型。
//!
//! 同一套代码两种模式:
//! - 单作品(电脑端独立游戏):安装包 Resources 下内嵌 `content/`(.awpkg v1 目录),启动即播。
//! - 作品库(移动端一个 App):从站点公开接口下载作品到应用数据目录,离线播放。
//!
//! 媒体经自定义协议 `awpkg` 从当前作品目录读取,支持 Range(视频拖动/分段加载必需)。

mod awpkg;
mod library;
mod orientation;
#[cfg(feature = "steam")]
mod steam;

use std::path::PathBuf;
use std::sync::{Mutex, OnceLock};
use std::time::Instant;

/// 进程启动时刻,用于测量启动到前端首次调用的耗时
static STARTED: OnceLock<Instant> = OnceLock::new();

use serde::Serialize;
use tauri::{Manager, State};

/// 当前打开的作品内容目录(含 manifest.json / bundle.json / data/)
#[derive(Default)]
pub struct CurrentContent(pub Mutex<Option<PathBuf>>);

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct AppInfo {
    /// "single" = 安装包内嵌作品;"library" = 作品库
    mode: &'static str,
    platform: &'static str,
    title: Option<String>,
    steam: Option<String>,
    /// 启动即跑媒体自检:环境变量 AW_SELFTEST=1,或应用数据目录下存在 selftest 文件(移动端用)
    selftest: bool,
    /// 自动化验证(移动端无人点击):AW_AUTOWORK=<作品id> 时自动下载该作品、自检后播放
    auto_work: Option<String>,
}

fn bundled_content(app: &tauri::AppHandle) -> Option<PathBuf> {
    let dir = app.path().resource_dir().ok()?.join("content");
    dir.join("manifest.json").is_file().then_some(dir)
}

#[tauri::command]
fn app_info(app: tauri::AppHandle, current: State<CurrentContent>) -> AppInfo {
    if let Some(t) = STARTED.get() {
        println!("[timing] 启动到前端首次调用 {} ms", t.elapsed().as_millis());
        if let Ok(d) = app.path().app_data_dir() {
            println!("[paths] app_data_dir = {}", d.display());
        }
    }
    let single = bundled_content(&app);
    let title = single.as_ref().and_then(|d| awpkg::read_manifest(d).ok()).map(|m| m.title);
    if let Some(dir) = single {
        *current.0.lock().unwrap() = Some(dir);
    }
    // 单作品:窗口标题用作品名(通用壳编译时的标题是 ActiWave Player)
    if let (Some(t), Some(w)) = (&title, app.get_webview_window("main")) {
        let _ = w.set_title(t);
    }
    AppInfo {
        mode: if title.is_some() { "single" } else { "library" },
        platform: std::env::consts::OS,
        title,
        #[cfg(feature = "steam")]
        steam: Some(steam::status()),
        #[cfg(not(feature = "steam"))]
        steam: None,
        selftest: std::env::var("AW_SELFTEST").is_ok_and(|v| v == "1")
            || app.path().app_data_dir().is_ok_and(|d| d.join("selftest").exists()),
        // 环境变量(桌面/iOS 模拟器)或应用数据目录下的 autowork 文件(Android 无法传环境变量)
        auto_work: std::env::var("AW_AUTOWORK").ok().filter(|v| !v.is_empty()).or_else(|| {
            let dir = app.path().app_data_dir().ok()?;
            let id = std::fs::read_to_string(dir.join("autowork")).ok()?.trim().to_owned();
            println!("[autowork] {}", dir.display());
            (!id.is_empty()).then_some(id)
        }),
    }
}

#[tauri::command]
fn current_manifest(current: State<CurrentContent>) -> Result<awpkg::Manifest, String> {
    let dir = current.0.lock().unwrap().clone().ok_or("尚未打开作品")?;
    awpkg::read_manifest(&dir)
}

/// 自检报告:打到 stdout(桌面/模拟器控制台)并写入应用数据目录 selftest-report.json
#[tauri::command]
fn report(app: tauri::AppHandle, text: String) {
    println!("[selftest-report] {text}");
    if let Ok(dir) = app.path().app_data_dir() {
        let _ = std::fs::create_dir_all(&dir);
        let _ = std::fs::write(dir.join("selftest-report.json"), &text);
    }
}

/// 读取当前作品的 bundle.json(原样返回,前端负责把 awpkg://{key} 换成本平台的协议地址)
#[tauri::command]
fn load_bundle(current: State<CurrentContent>) -> Result<serde_json::Value, String> {
    let dir = current.0.lock().unwrap().clone().ok_or("尚未打开作品")?;
    let text = std::fs::read_to_string(dir.join("bundle.json")).map_err(|e| e.to_string())?;
    serde_json::from_str(&text).map_err(|e| e.to_string())
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let _ = STARTED.set(Instant::now());
    tauri::Builder::default()
        .manage(CurrentContent::default())
        .manage(library::Downloads::default())
        .register_asynchronous_uri_scheme_protocol("awpkg", |ctx, request, responder| {
            let app = ctx.app_handle().clone();
            std::thread::spawn(move || {
                let dir = app.state::<CurrentContent>().0.lock().unwrap().clone();
                responder.respond(awpkg::serve(dir.as_deref(), &request));
            });
        })
        .invoke_handler(tauri::generate_handler![
            app_info,
            load_bundle,
            current_manifest,
            report,
            library::list_local,
            library::download_work,
            library::cancel_download,
            library::delete_work,
            library::open_work,
            orientation::set_orientation,
        ])
        .setup(|_app| {
            #[cfg(feature = "steam")]
            steam::init();
            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}

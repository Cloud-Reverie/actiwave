//! 移动端屏幕方向(ADR-047):作品库竖屏、进入影游横屏。
//! Tauri 2 无官方方向插件,直接调原生接口:
//! - Android:Activity.setRequestedOrientation(SENSOR_PORTRAIT / SENSOR_LANDSCAPE)
//! - iOS:给 App 代理动态加 application:supportedInterfaceOrientationsForWindow:,
//!   返回当前允许的方向;切换时通知根控制器刷新,并请求窗口场景旋转(iOS 16+)。
//!   Info.plist 需同时声明竖屏与横屏,否则系统不允许切换。
//! 桌面端无操作。

#[cfg(target_os = "ios")]
mod ios {
    use std::sync::atomic::{AtomicUsize, Ordering};
    use std::sync::Once;

    use objc2::ffi::class_addMethod;
    use objc2::runtime::{AnyObject, Imp, Sel};
    use objc2::rc::Retained;
    use objc2::{sel, AllocAnyThread};
    use objc2_foundation::MainThreadMarker;
    use objc2_ui_kit::{
        UIApplication, UIInterfaceOrientationMask, UIWindowScene, UIWindowSceneGeometryPreferencesIOS,
    };

    static MASK: AtomicUsize = AtomicUsize::new(UIInterfaceOrientationMask::Portrait.0);
    static INSTALL: Once = Once::new();

    unsafe extern "C-unwind" fn supported(_this: *mut AnyObject, _cmd: Sel, _app: *mut AnyObject, _window: *mut AnyObject) -> usize {
        MASK.load(Ordering::Relaxed)
    }

    /// 只在主线程调用
    pub fn set(landscape: bool) {
        let Some(mtm) = MainThreadMarker::new() else { return };
        let app = UIApplication::sharedApplication(mtm);
        INSTALL.call_once(|| unsafe {
            if let Some(delegate) = app.delegate() {
                let obj = Retained::as_ptr(&delegate) as *const AnyObject;
                let cls = (*obj).class();
                let imp: Imp = std::mem::transmute(supported as unsafe extern "C-unwind" fn(_, _, _, _) -> usize);
                // 代理若已实现该方法,addMethod 返回 false,保持原实现(Tauri/tao 默认未实现)
                class_addMethod(
                    cls as *const _ as *mut _,
                    sel!(application:supportedInterfaceOrientationsForWindow:),
                    imp,
                    c"Q@:@@".as_ptr(),
                );
            }
        });
        let mask = if landscape { UIInterfaceOrientationMask::Landscape } else { UIInterfaceOrientationMask::Portrait };
        MASK.store(mask.0, Ordering::Relaxed);
        for scene in app.connectedScenes().allObjects().iter() {
            let Ok(scene) = scene.downcast::<UIWindowScene>() else { continue };
            for window in scene.windows().iter() {
                if let Some(vc) = window.rootViewController() {
                    vc.setNeedsUpdateOfSupportedInterfaceOrientations();
                }
            }
            let prefs = UIWindowSceneGeometryPreferencesIOS::initWithInterfaceOrientations(
                UIWindowSceneGeometryPreferencesIOS::alloc(),
                mask,
            );
            scene.requestGeometryUpdateWithPreferences_errorHandler(&prefs, None);
        }
    }
}

#[tauri::command]
pub fn set_orientation(app: tauri::AppHandle, landscape: bool) -> Result<(), String> {
    #[cfg(target_os = "ios")]
    {
        app.run_on_main_thread(move || ios::set(landscape)).map_err(|e| e.to_string())?;
    }
    #[cfg(target_os = "android")]
    {
        use tauri::Manager;
        let window = app.get_webview_window("main").ok_or("找不到主窗口")?;
        window
            .with_webview(move |wv| {
                wv.jni_handle().exec(move |env, activity, _webview| {
                    // ActivityInfo.SCREEN_ORIENTATION_SENSOR_LANDSCAPE = 6,SENSOR_PORTRAIT = 7
                    let value = if landscape { 6 } else { 7 };
                    let _ = env.call_method(activity, "setRequestedOrientation", "(I)V", &[value.into()]);
                });
            })
            .map_err(|e| e.to_string())?;
    }
    #[cfg(not(any(target_os = "ios", target_os = "android")))]
    {
        let _ = (app, landscape);
    }
    Ok(())
}

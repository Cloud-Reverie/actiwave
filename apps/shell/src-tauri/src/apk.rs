//! 安卓单作品安装包(ADR-099):作品内容放在 APK 的 assets/content/ 下,直接从安装包里读,
//! 不解压到磁盘(省一份空间,装好就能玩)。
//! 出包时这些文件不压缩,所以系统能给出「安装包文件 + 起点 + 长度」,视频的分段读取和读普通文件一样。

use std::ffi::CString;
use std::fs::File;
use std::io::{Error, ErrorKind};
use std::path::Path;
use std::ptr::NonNull;
use std::sync::OnceLock;

use jni::objects::{GlobalRef, JObject};
use jni::JavaVM;
use ndk::asset::AssetManager;

struct Assets {
    manager: AssetManager,
    /// AAssetManager 的寿命跟着这个 Java 对象,要一直拿着它的引用
    _java: GlobalRef,
}

static ASSETS: OnceLock<Option<Assets>> = OnceLock::new();

fn assets() -> Option<&'static AssetManager> {
    let load = || -> Result<Assets, String> {
        let ctx = ndk_context::android_context();
        let vm = unsafe { JavaVM::from_raw(ctx.vm().cast()) }.map_err(|e| e.to_string())?;
        let mut env = vm.attach_current_thread().map_err(|e| e.to_string())?;
        let context = unsafe { JObject::from_raw(ctx.context().cast()) };
        let java = env
            .call_method(&context, "getAssets", "()Landroid/content/res/AssetManager;", &[])
            .and_then(|v| v.l())
            .map_err(|e| e.to_string())?;
        let java = env.new_global_ref(java).map_err(|e| e.to_string())?;
        let ptr = unsafe { ndk_sys::AAssetManager_fromJava(env.get_raw().cast(), java.as_obj().as_raw().cast()) };
        let manager = unsafe { AssetManager::from_ptr(NonNull::new(ptr).ok_or("AAssetManager 为空")?) };
        Ok(Assets { manager, _java: java })
    };
    ASSETS
        .get_or_init(|| load().map_err(|e| println!("[apk] 拿不到安装包资源: {e}")).ok())
        .as_ref()
        .map(|a| &a.manager)
}

/// 打开 assets/content/{rel},返回安装包文件和这个文件在里面的位置、长度
pub fn open(rel: &Path) -> std::io::Result<(File, u64, u64)> {
    let missing = || Error::from(ErrorKind::NotFound);
    let name = CString::new(format!("content/{}", rel.to_str().ok_or_else(missing)?)).map_err(|_| missing())?;
    let asset = assets().ok_or_else(missing)?.open(&name).ok_or_else(missing)?;
    let fd = asset.open_file_descriptor()?;
    Ok((File::from(fd.fd), fd.offset as u64, fd.size as u64))
}

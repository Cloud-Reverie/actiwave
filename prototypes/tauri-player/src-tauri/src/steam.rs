//! Steamworks 接入验证(--features steam)。
//! 原型只验证:能编译链接、启动时初始化、拿到玩家名;Steam 客户端未运行时优雅降级。
//! 开发期用 Valve 的测试 AppID 480(Spacewar);正式上架每部作品各自的 AppID。

use std::sync::OnceLock;

static STATUS: OnceLock<String> = OnceLock::new();

pub fn init() {
    let status = match steamworks::Client::init_app(480) {
        Ok(client) => format!("已连接 Steam,玩家:{}", client.friends().name()),
        Err(e) => format!("Steam 未连接(按无 Steam 运行):{e}"),
    };
    let _ = STATUS.set(status);
}

pub fn status() -> String {
    STATUS.get().cloned().unwrap_or_else(|| "未初始化".into())
}

// 桌面端入口;移动端从 lib.rs 的 mobile_entry_point 进入
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

fn main() {
    actiwave_player_lib::run()
}

# 调研 · Tauri 2 四端壳层原型（2026-11-19）

> 目的：验证能否用一套技术栈覆盖 Mac / Windows / iOS / Android，替换现有 Flutter 导出播放器。原型在 `prototypes/tauri-player/`，测试作品为《雨停之前》（25 个文件，15 段视频 + 10 张图，17.2 MB）。结论待用户拍板后写 ADR。

## 结论

**值得更换。** 一套 Tauri 2 代码在四端都跑通了：网页播放器 `@actiwave/runtime-react` 原样复用，媒体从本地内容包经自定义协议读取，四端自检全部通过，包体是 Flutter 版的五分之一。剩余风险集中在 iOS 视频预取、手机竖屏适配、Steam 覆盖层和真机/上架环节，都不推翻选型。

## 架构

- 同一套代码两种模式：安装包内嵌 `Resources/content/`（.awpkg v1 目录）即**电脑端单作品**；否则为**移动端作品库**，从站点公开接口下载作品到应用数据目录离线游玩。
- Rust 注册 `awpkg` 协议，从当前作品目录读文件，支持单段 HTTP Range（206/416）、路径越界拒绝。前端用 `convertFileSrc(key, "awpkg")` 把 bundle 里的 `awpkg://{key}` 换成本平台地址（macOS/iOS `awpkg://localhost/…`，Windows/Android `http://awpkg.localhost/…`）。
- 自检模式逐个加载图片/视频（解码、拖到中段验证 Range）、测无手势有声/静音自动播放、模拟播放器 A/B 双缓冲交替 4 段；报告写入应用数据目录并打到日志。

## 四端实测

| 平台 | 运行环境 | 媒体 | 有声自动播放 | A/B 交替 | 视频预加载 | 包体 |
| --- | --- | --- | --- | --- | --- | --- |
| macOS | WKWebView | 25/25 | 允许 | 4/4 | 可以 | .app 22.3 MB（壳 5.8 MB），zip 20.1 MB |
| Windows | WebView2（Edge 157），GitHub windows-latest | 25/25 | 允许 | 4/4 | 可以 | NSIS 安装包 19.7 MB，exe 8.3 MB |
| iOS | 模拟器 iPhone 18 Pro，iOS 18.7 | 25/25 | 允许 | 4/4 | **不可以**（不播放就不取数据） | .app 6.8 MB（不含作品） |
| Android | 模拟器 Pixel 8，Android 15，系统 WebView 124 | 25/25（断网复测仍 25/25） | 允许 | 4/4 | 可以 | APK 8.5 MB，AAB 5.2 MB（不含作品） |

其他数据：

- 启动到前端首次调用：macOS 正式版 325～420 ms；Android 调试版在软件渲染模拟器上 759 ms。
- 移动端下载整部作品：iOS 模拟器 4.3 s，Android 模拟器 3.9 s（25 个文件，逐个流式落盘并计算 SHA-256）。
- Android 上用 adb 点击完整走了标题 → 选角 → 正片：视频播放、旁白与对白字幕、点击推进均正常。
- 构建耗时：macOS 通用壳 39 s（Rust 冷编译 1 分钟内）；iOS 模拟器 45 s；Android 调试 APK 2 分钟、正式版 51 s；Windows 在云端首次冷编译 9.5 分钟（之后有缓存）。

## 与 Flutter 方案对比

| | Flutter（现状） | Tauri 2（原型） |
| --- | --- | --- |
| 播放器 | Dart 重写，缺立绘、BGM、存档，引擎经 QuickJS 桥接 | 与网站同一份 React 播放器，功能一致，网站修复自动带上 |
| 同一作品 Mac 包 | zip 108.5 MB | zip 20.1 MB |
| 每部作品出包 | 每次 `flutter build macos` | 预构建一个壳，复制内容 + 改 Info.plist + 签名，用时不到 1 秒 |
| 四端 | 目前只有 macOS 工程 | 四端同一套代码已跑通 |
| Steam | 未验证 | Rust `steamworks` 可编译链接；Steam 未运行时正常降级 |

## 已排除的不确定点

1. 自定义协议能否在四种 WebView 里播视频、支持拖动：能（Range 生效）。
2. 不经点击能否有声自动播放：四端都能（Tauri 移动端关闭了手势限制）。
3. A/B 双缓冲由程序触发切换：四端都能。
4. 移动端下载与离线：能，断网后照常播放。
5. 电脑端单作品出包是否要逐部编译：不需要，内容注入即可（macOS 已验证；Windows 便携目录 exe + content 已验证）。
6. Steamworks 能否接入：能编译链接，需随包附带 `libsteam_api.dylib` / `steam_api64.dll`，无 Steam 时不崩溃。

## 仍有的风险与待办

| 风险 | 影响 | 处理 |
| --- | --- | --- |
| iOS 不预加载视频 | 网页播放器预取下一拍失效，拍与拍之间可能停顿 | 播放器在隐藏缓冲上用静音播放再暂停来预热；需在真机上测 |
| 手机竖屏布局 | 标题页封面裁切严重，选角页标题压到状态栏 | 移动端锁横屏，或播放器加竖屏布局与安全区 |
| Steam 覆盖层（Shift+Tab） | 基于 WebView 的应用通常无法显示 Steam 覆盖层 | 覆盖层非上架硬性要求；成就、云存档走 API 不受影响；需在装有 Steam 的机器上实测 |
| 未在真机/真实 Steam 客户端上测 | iOS 真机、Windows 人工游玩、Steam 连接状态都未验证 | 需要苹果开发者账号、一台 Windows 机器、安装 Steam |
| 大体量作品后台下载 | 移动端切到后台后 Rust 下载会被系统挂起 | 正式版接入系统后台下载（iOS URLSession / Android WorkManager）或分段续传 |
| 服务端缺内容清单接口 | 移动端下载的摘要是本地计算的，无法与服务端比对 | 新增公开的版本 manifest 接口（发布时已有 SHA-256） |
| 上架合规 | iOS 需举报屏蔽、内购；作品包只能是数据 | 见需求文档"移动端发行" |

## 复现

```bash
cd code/prototypes/tauri-player
node scripts/fetch-awpkg.mjs https://actiwave.ai <作品id> <输出目录>/content   # 生成测试内容包
pnpm tauri build --bundles app                                               # macOS 通用壳
AW_SELFTEST=1 "<作品>.app/Contents/MacOS/actiwave-player"                   # 自检（内嵌内容时）
pnpm tauri ios build --target aarch64-sim                                    # iOS 模拟器
pnpm tauri android build --debug --target aarch64 --apk                      # Android
```

移动端自动化：iOS 用 `SIMCTL_CHILD_AW_AUTOWORK=<作品id> xcrun simctl launch …`；Android 在应用数据目录写 `autowork` 文件（内容为作品 id）。Windows 见 `.github/workflows/proto-tauri.yml`。

## 追记（2026-11-20）

- 用户在 iPhone 17e（iOS 27.2）与 Mac 上真机试玩：视频切换流畅，竖屏排版不佳。已按 ADR-047 采用 Tauri 2，手机先锁横屏并做紧凑排版。
- 上表"iOS 不预加载视频"的风险不成立：播放器预取下一拍是先 `fetch` 成 Blob，不依赖 `<video preload>`，真机无停顿，不需要另做预热。

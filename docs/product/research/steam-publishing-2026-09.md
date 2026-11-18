# 调研备忘 ·「自动发布到 Steam」可行性(2026-09-13)

> 用户拍板:结论沉淀、暂不立项。将来立项时以本文件为起点,先重验 Steam 侧政策是否变化。

## 三层结论

| 层次 | 可行性 | 依据 |
|---|---|---|
| 自动上传构建/更新到**已有** App | ✅ 完全可行(业界标准 CI 做法) | steamcmd `+login +run_app_build app_build.vdf +quit`;构建机一次性交互登录缓存 `ssfn*` sentry 后可无人值守;VDF `setlive` 可自动推构建到指定分支 |
| 每个用户作品**独立上架** Steam | ❌ 不可行(政策硬限制,非技术问题) | AppID 创建无 API、只能在 Steamworks 后台人工建;每 App 一次性 $100 Steam Direct 费(满 $1000 回收);每个商店页必须过 Valve 人工审核(3~5 个工作日)且无编辑 API |
| 平台化承载海量用户作品 | ✅ 可行 | 单一「凌波」Steam App(播放器/合集)+ 用户作品自动上传 Workshop 条目(steamcmd workshop VDF 或 ISteamUGC);作品数量无上限、零审核费、全自动。代价:作品无独立商店页,内容合规责任在我们这个 App |

## Steam 侧技术事实(2026-09 现状)

- **steamcmd 自动上传**:`run_app_build` 上传 depot;登录 2FA 靠 sentry 缓存(game-ci/steam-deploy、Codemagic 等 CI 均此做法)。运维风险:token 过期/异地失效需一次人工恢复;连续命令行登录失败会触发临时锁定。
- **Workshop 自动上传**:官方路 = `ISteamUGC`(SDK,CreateItem/SubmitItemUpdate)或 steamcmd workshop VDF 构建;玩家在 Steam 客户端订阅即得。
- **上架(AppID/商店页)无自动化通道**:社区多年诉求无官方方案(仅 user/auth 类 Web API)。

## 代码侧现状(立项时的缺口清单)

- **已预留、基本 target 无关**:downloads 投影(`works.service.resolveDownloads`)与消费端弹层(`work-download-button.tsx` 的 `steam` key 已硬编码)——DB enum 加值后 Steam 按钮自动点亮,前端零改动;`.awpkg` manifest 的 sha256/size 设计即对齐 Steam depot 增量(ADR-034 当初的预留)。
- **硬缺口(按链路序)**:① `EXPORT_TARGET_VALUES`/pgEnum 仅 `macos-app`(enums.ts + 0015 迁移,需 ALTER TYPE);② `BuilderTaskSchema` 无 target 字段;③ claim 队列写死单队列 `export.macos-app`(builder.controller);④ 交产物形状假设「done 必带 .app.zip」(storageKey 模板);⑤ builder 无 target 分派;⑥ player 仅 macOS 平台目录(content 探测路径是 .app 专属假设)。
- **构建机约束**:builder 在 mac;flutter build windows 必须在 Windows 上(无交叉)。Steam 可先做 mac-only depot(mac-only Steam 游戏合法),Windows 构建机后补。

## 前置条件(立项前必须拿到)

1. Steamworks 合作账号(一次性入伙 $100 + 首 App 费 $100,注册/税务约 30 天流程)。
2. 人工创建 App + depot,拿到 AppID/DepotID;steamcmd 账号在该 App 的「构建发布」权限。
3. 凭据放构建机的安全方案(sentry 文件 + 登录密码走环境注入,不入库)。

## 来源

- [Steamworks 上传文档](https://partner.steamgames.com/doc/sdk/uploading) / [Steam Direct 费用](https://partner.steamgames.com/doc/gettingstarted/appfee) / [商店页审核流程](https://partner.steamgames.com/doc/store/review_process) / [Workshop 实现](https://partner.steamgames.com/doc/features/workshop/implementation)
- CI 实践:[game-ci/steam-deploy](https://github.com/game-ci/steam-deploy)、[Codemagic Steam 发布](https://docs.codemagic.io/yaml-publishing/steam/)、[r/gamedev: 商店页无 API](https://www.reddit.com/r/gamedev/comments/5eap3s/cli_or_api_to_control_the_steamworks_store_page/)

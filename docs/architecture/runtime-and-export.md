# 运行时与导出

> 相关决策：ADR-023、ADR-028、ADR-034、ADR-039。内容格式见 [product/content-model.md](../product/content-model.md)。

## 引擎（packages/runtime-core）

纯函数状态机：`transition(state, event, bundle) → { state, commands }`，不碰 DOM、时钟和随机数，同一输入恒得同一输出。

- 事件：`START`、`SELECT_STORYLINE`、`ADVANCE`、`SELECT_OPTION`、`LOAD`。
- 指令：`SELECT_STORYLINE`（选角画面）、`RENDER_BEAT`（一拍画面）、`SHOW_CHOICES`（选择卡）、`END`（结局）。
- 执行顺序：进镜先应用分镜 `effects` → 逐拍推进 → 拍上锚定的选择卡弹出等待 → 选项按序执行 `effects` 后 `goto` 或顺序继续 → 镜内拍尽按分支图边路由 → 结局镜播完结束。死胡同按结局处理，避免卡死。
- `peekNextBeat`：只读预取下一拍，供壳层预加载视频。
- 呈现推导：背景取拍里 `@` 到的场景实体主图，立绘取 `@` 到的人物（全身正面优先）。
- 存档：`serialize` / `deserialize`；`schemaVersion` 或引擎版本不同、引用的线或分镜已不存在时拒绝读档。

### 已知缺陷（2026-11-18 审计复现）

| 问题 | 位置 | 影响 |
| --- | --- | --- |
| 背景只在"当前没有背景"时更新，换场后仍是第一张场景图 | `presentBeat` | 所有无视频的拍 |
| 字幕 `narration` 直接取 `beat.description`，含 `@` 标记 | `renderBeat` | 玩家看到分镜制作描述 |
| 对白文本里 `@` 到的人物也会上立绘 | `beatMentions` | 不在场的人物出现在画面 |

## Web 播放器（packages/runtime-react）

`ActiwavePlayer`：标题画面、选角、AVG 画面（背景、立绘、文本框、选择卡、BGM）、结局。拍级视频用 A/B 双缓冲交叉淡化，预载下一拍；默认自动播放。

存档通过 `SaveStorage` 端口注入，Web 默认 localStorage：

- 发布版：键 `actiwave.save.{projectId}.v{version}`，**每次重新发布都会开新档**，旧进度不可读。
- 草稿试玩：键 `actiwave.save.{projectId}.draft`。
- 没有云存档。

## Bundle 组装

服务端 `ProjectsService.assemblePlayBundle`：全量校验 → 解析设定卡槽位 URL → 每拍取最新已采纳视频 → 选角卡解析 → 封面（`coverAssetId` 优先，否则首个场景定场图）。草稿试玩实时组装；发布时组装结果写入 `c_project_versions`（同时保存可编辑源快照与文件清单，见 [protocols/publication.md](../protocols/publication.md)）。

## 导出（macOS App）

```
创作端发布页「导出 Mac 应用」
  → server 写 c_export_jobs + 入队 export.macos-app（同一事务）
  → builder（macOS 构建机）轮询 /api/builder/tasks/next 领取，带租约与心跳
  → 拉取指定发布版本的 bundle 与文件 → 组 .awpkg 内容包
  → 复制 apps/player 模板 → flutter build macos → 注入内容 → ad-hoc 签名 → zip
  → POST /api/builder/tasks/result 交付 → 存储 → 消费端「下载 App」点亮
```

- `.awpkg`：`content/{manifest.json, bundle.json, data/{key}}`，bundle 内 `/api/files/{key}` 全部改写为 `awpkg://{key}`，manifest 带 sha256 与大小。
- 引擎复用：builder 用 esbuild 把 runtime-core 打成 IIFE，经 flutter_js（QuickJS）在 Dart 中调用。
- 构建机鉴权：`BUILDER_TOKEN`；远程模式环境变量 `BUILDER_REMOTE_URL`、`BUILDER_UPLOAD_URL`。

### 已知问题

- Flutter 播放器（`apps/player/lib`）没有立绘、BGM、存档，功能少于 Web 播放器。
- 只有 macOS 平台目录；ad-hoc 签名在 macOS 15 及以后需要用户到系统设置里手动放行。
- 构建机依赖一台常驻 Mac；离线时任务在队列中等待。
- 壳层路线（Flutter / Tauri / Electron）待重新评估，已列为近期重点。

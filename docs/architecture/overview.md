# 架构总览

> 描述 2026-11-18 的实际实现。设计初稿（2026-09-03）已归档于 `archive/plans/`，与现状有多处偏离，以本文为准。

## 部署拓扑

```
浏览器 ──HTTPS──▶ Cloudflare（免费版，边缘 TLS）──▶ 单台 VPS
                                                   ├─ 宿主 nginx :80/:443
                                                   │    ├─ /api/  → server :3001
                                                   │    └─ /      → web    :3002
                                                   ├─ server（NestJS）  ──┐
                                                   ├─ agent（worker）   ──┼─▶ Postgres 17（业务数据 + pg-boss 队列）
                                                   ├─ builder（导出）   ──┘
                                                   └─ Docker 存储卷（全部媒体与导出包）
外部：MiniMax API（文本/图片/视频）← server、agent
```

生产以 docker compose 运行五个容器（postgres / server / agent / builder / web），nginx 在宿主机。部署方法见 [operations/deploy.md](../operations/deploy.md)。

## 代码结构

| 路径 | 作用 |
| --- | --- |
| `apps/server` | NestJS（Fastify 适配器）模块化单体，API 前缀 `/api`，端口 3001 |
| `apps/web` | Next.js 16 唯一站点：公开区（SSR）、`/create` 创作端、`/admin` 管理端，端口 3002 |
| `apps/agent` | 常驻 worker，无 HTTP 面；消费 `asset.generate`、`asset.video` 队列，生成图片和视频 |
| `apps/builder` | 导出 worker（ADR-048）：生产为 compose 中的 Linux 容器，本地模式消费导出队列，用镜像内置的通用壳注入作品内容出 Mac / Windows / 安卓包；远程模式（HTTPS 轮询 server）保留备用 |
| `apps/shell` | 客户端壳层（Tauri 2，ADR-047）：电脑端单作品 App 与移动端作品库 App，界面复用 `runtime-react`；Rust 部分在 `src-tauri/`，iOS / Android 工程在 `src-tauri/gen/` |
| `packages/dsl` | 剧本格式 zod schema、校验、归一化（全仓枢纽） |
| `packages/runtime-core` | 运行时引擎：纯函数状态机，零 DOM 依赖 |
| `packages/runtime-react` | Web 播放器组件 `ActiwavePlayer` 与存档端口；子路径 `scroll` 是剧情长卷绘制组件（编辑器与剧情回廊共用，ADR-053） |
| `packages/theme` | 作品主题：schema 与归一化、预设、OKLCH 配色推导与对比度修正、纹样包注册表（纯 TS，ADR-053） |
| `packages/story-map` | 剧情长卷模型：节点矩形、正交轨道、选项点、条件闸、未接入、LR / TB；分支图布局与深度（判定线与选择线一起算，编辑器画布与剧情回廊兜底共用，ADR-065）（纯 TS，ADR-053） |
| `packages/runtime-web` | 占位，未实现 |
| `packages/api` | API 契约（zod）、类型化 client、TanStack Query hooks；取自表定义的列在构建期派生（`src/derive` → `src/contract/table-views.gen.ts`），运行时不加载表定义（ADR-066） |
| `packages/db` | Drizzle 表定义、枚举（零依赖出口 `@actiwave/db/enums`，契约只从这里取值）、迁移（`drizzle/`）、预算与文件引用的共享事务逻辑 |
| `packages/queue` | pg-boss 封装与任务契约 |
| `packages/llm` | 文本模型 Provider（MiniMax、Mock）、结构化输出、密钥加解密 |
| `packages/generation` | 图片/视频生成器（MiniMax、Mock）与能力降级 |
| `packages/storage` | 存储适配器（本地磁盘，流式读写） |
| `packages/wiki` | 凌波 Wiki 的文章、搜索与会变的数字块；网页 `/wiki`、名词小弹窗和小秘书共用（纯 TS，ADR-094） |
| `packages/config` | 共享 tsconfig |
| `marketing/` | 投资人页、宣传概念页与宣传片制作脚本（产物在工作区，不进 git） |

## server 模块

| 模块 | 职责 |
| --- | --- |
| `auth`、`users` | 注册登录、个人资料、改密、自助开通创作者、页面权限自查（`/api/users/can`） |
| `admin` | 用户与角色、Casbin 路径规则管理 |
| `projects` | 作品、设定集、分支图、分镜、剧情线、选角、草稿试玩、发布与下线、新建向导 |
| `assets` | 资产库、上传、生成任务受理、任务列表；`files` 控制器提供 `/api/files/*` 公开读取（支持 Range） |
| `llm` | 渠道、模型、技能管理，技能执行（SSE），用量与预算 |
| `publishing` | 公开作品列表、详情、版本 Bundle、改编 |
| `exports`、`builder` | 导出任务创建；构建机领取、心跳、提交产物 |
| `client-app` | 移动端作品库相关（ADR-049）：云存档、屏蔽、举报与管理员下架、账号删除 |
| `monitor`、`health` | 管理端服务监控；健康检查（`/api/health`、`/api/health/deep`） |

## 数据

| 领域 | 表 |
| --- | --- |
| 账号与权限 | `users`、`roles`、`user_roles`、`casbin_rule` |
| 客户端与内容安全 | `c_cloud_saves`、`c_reports`、`c_user_blocks`（ADR-049） |
| 内容 | `c_projects`、`c_codex_entities`、`c_storyboard_maps`、`c_shots`、`c_project_history`、`c_project_versions`、`c_theme_presets`（我的主题预设，ADR-053） |
| 资产与文件 | `c_assets`、`c_asset_folders`、`c_blobs`、`c_asset_files`、`c_version_files`、`c_file_control` |
| 生成与预算 | `c_ai_channels`、`c_ai_models`、`c_ai_skill_settings`、`c_ai_skill_models`、`c_ai_ledger`、`c_ai_adjustments`、`c_ai_usage_daily`、`c_ai_channel_bills`、`c_ai_channel_months`、`c_llm_budgets`、`c_budget_control`、`c_generation_executions` |
| 导出与监控 | `c_export_jobs`、`service_heartbeats` |

迁移在 `packages/db/drizzle/`（0000–0030），部署时自动执行。

## 关键设计约束

1. **内容模型自有**：剧本格式不绑定任何生成后端，第三方能力只走适配器（`packages/llm`、`packages/generation`）。
2. **一套引擎**：Web 与导出 App 共用 `runtime-core`；壳层各自实现（目前已出现功能差，见 [runtime-and-export.md](runtime-and-export.md)）。
3. **只走队列，不互调 REST**：server 受理任务时在同一事务里写业务行和队列记录，agent / builder 消费（[protocols/task.md](../protocols/task.md)）。
4. **授权两层**：路由级由 Casbin 判定，资源归属在 service 层校验，非作者一律 404（[auth.md](auth.md)）。

## 与最初设计的偏离

| 原设计 | 现状 |
| --- | --- |
| BullMQ + Redis | pg-boss（同库，事务入队） |
| 阿里云 OSS + CDN，MinIO 本地 | 本地 Docker 卷，由 server 进程流式提供 |
| Studio（Vite）+ 公共站双前端 | 单一 Next.js 站点 |
| Electron / Capacitor 打包 | Tauri 2 壳层复用网页播放器（ADR-047），Flutter 播放器已删除 |
| Tailwind + shadcn、Zustand | 手写 CSS 与设计 token；未用 Zustand |
| JWT RS256 + refresh + httpOnly cookie | HS256 单令牌 7 天，存 localStorage |
| LibTV 为首个生成适配器 | 仅 MiniMax |
| 文本生成走 worker | 文本生成在 server 进程内同步 SSE，全站 4 个并发槽 |

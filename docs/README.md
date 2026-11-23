# ActiWave · 凌波 文档

AI 原生互动影游创作与发布平台。本目录是项目文档的唯一权威来源，随代码进 git；只和某台电脑、某台服务器或某个人有关的内容不放这里，放工作区的 `memory/`。

## 按角色阅读

| 你是 | 先读 | 再读 |
| --- | --- | --- |
| 第一次接触项目 | [overview.md](overview.md) | [product/requirements.md](product/requirements.md)、[architecture/overview.md](architecture/overview.md) |
| 要写代码 | [development/setup.md](development/setup.md) | [development/pitfalls.md](development/pitfalls.md)、[development/testing.md](development/testing.md)、相关 [ADR](adr/README.md) |
| 改剧本格式或播放器 | [product/content-model.md](product/content-model.md) | [architecture/runtime-and-export.md](architecture/runtime-and-export.md) |
| 改 AI 生成、预算 | [architecture/generation.md](architecture/generation.md) | [protocols/task.md](protocols/task.md)、[protocols/budget.md](protocols/budget.md) |
| 发布上线、排障 | [operations/deploy.md](operations/deploy.md) | [operations/troubleshooting.md](operations/troubleshooting.md)、[operations/backup-and-recovery.md](operations/backup-and-recovery.md) |
| 做界面 | [design/design-system.md](design/design-system.md) | 工作区 `artifact/design-update-2026-11-15/`（设计稿 v2.6）；剧情画布与作品主题的目标规格 [design/story-scroll-and-themes.md](design/story-scroll-and-themes.md) 与改造方案 [plans/story-scroll-themes-plan.md](plans/story-scroll-themes-plan.md)（ADR-053，待实现） |

## 目录

| 目录 | 内容 | 维护规则 |
| --- | --- | --- |
| `overview.md` | 产品定位、当前状态、已知问题 | 每次里程碑或上线后更新 |
| `product/` | 需求、内容模型（DSL）、调研资料 | 需求变化时更新；`research/` 只追加 |
| `architecture/` | 现状架构，按领域分篇 | 描述"现在是什么"，与代码不符即改 |
| `protocols/` | 任务、预算、编辑、文件、发布五个跨模块协议 | 协议变更必须同步改文档 |
| `design/` | 设计体系与 Logo 规范 | 与设计稿同步 |
| `operations/` | 部署、排障、备份恢复 | 不写服务器地址和任何凭据 |
| `development/` | 本地开发、测试、坑清单 | 新坑按 ID 追加 |
| `adr/` | 架构决策记录，一条一个文件 | 只追加；取代关系写进索引 |
| `plans/` | 进行中的技术改造方案 | 完成后移入 `archive/plans/` |
| `archive/` | 已完成的计划、验收与进度报告 | 只读，不再更新 |

## 写文档的约定

- 现状类文档写"现在是什么"，不写过程；过程和取舍写 ADR。
- 引用决策和坑用 ID（`ADR-042`、`P-06`），不用文件路径或"第几条"。
- 服务器地址、SSH、密码、令牌一律不进本目录。

# 项目概览

> 更新于 2026-11-18（接手审计后）。

## 定位

ActiWave · 凌波（actiwave.ai）是 AI 原生的互动影游（AVG）创作与发布平台：创作者用 AI 生成世界观、人物场景图、分支剧情和拍级视频，手动精修后发布到站内供玩家在线游玩，也可以导出为独立 App。

首发市场：**先出海**（2026-11-18 决定）。导出 App 是近期重点：iOS / Android 做一个凌波 App、作品在应用内发行；Mac / Windows 每部作品一个独立游戏 App，目标上 Steam（2026-11-19 决定）。

## 当前能走通的链路

注册 → 凭邀请码开通创作者（或管理员授予）→ 新建向导（AI 生成设定、人物、剧情）→ 人物与场景图组、拍级首帧和视频生成 → 分支图与分镜编辑 → 草稿试玩 → 发布到站内 → 匿名玩家游玩 → 导出 macOS App。

线上有三部公开作品：《雾都疑云》《长夜烬明》《雨停之前》。

## 完成度

| 需求 | 状态 |
| --- | --- |
| 用户与权限 | 基本完成：用户名密码、三角色 RBAC（Casbin，可后台配置）、登录锁定、改密 |
| AI 生产与交互微调 | 部分：文本、图片、视频可用，仅 MiniMax 一家；无配音、BGM 生成 |
| 多平台打包 | 部分：仅 macOS（ad-hoc 签名），依赖外部构建机 |
| 资产管理 | 部分：用户资产库可用；上传仅图片；通用资产/卡包未做 |
| 付费、会员、分账 | 未开始（只有生成成本预算） |
| 上架三方商店 | 未开始 |
| 站内发布 | 基本完成；缺内容审核、作品详情页、评论评分 |

详见 [product/requirements.md](product/requirements.md)。

## 已知问题（2026-11-18 审计）

完整审计报告：<https://claude.ai/artifact/DEPQsvgsF66kVq99ksULrG>。摘要：

- **运行时**：背景换场、字幕显示情节描述、台词提及人物上立绘三个问题已于 2026-11-18 在引擎修复；部署新版 web 后对已发布作品生效，已导出的 App 需重新导出。见 [architecture/runtime-and-export.md](architecture/runtime-and-export.md)。
- **运维**：生产备份关闭，数据库与全部媒体在单台 VPS 本地卷；部署在生产机现场构建。
- **安全与成本**：源站 80/443 可直连，限流可伪造绕过；预算默认 shadow（只记录不拦截）；令牌存 localStorage、7 天有效。
- **合规**：无内容审核、举报下架、AI 生成标注。
- **工程**：CI 已于 2026-11-18 在 GitHub Actions 跑通（ADR-046，单次约 4 分钟）；部署改为在 Actions 手动运行 Deploy，由 CI 构建镜像交付服务器。
- **创作体验**（2026-11-25 补充）：按创作者身份做完两部示范作品后的问题清单与优先级，见 [product/research/creator-feedback-2026-11.md](product/research/creator-feedback-2026-11.md)。最突出的三项：创作者挂不上 BGM、也没有配音；没有批量生成与首帧审核流程；图组人物不一致。整改计划见 [archive/plans/creator-experience-remediation-2026-11.md](archive/plans/creator-experience-remediation-2026-11.md)（ADR-054～059），2026-11-26 上线，2026-11-29 归档；主题生成任务化（1.3）延后到换用支持图片的模型时做。
- **玩家端体验**（2026-11-27 补充）：作品主题只改播放器的颜色和字体，界面骨架对所有作品都一样。升级计划（主题包扩展为整套播放器皮肤，补结局、图鉴、章节等外围系统）见 [archive/plans/player-skin-and-experience-2026-11.md](archive/plans/player-skin-and-experience-2026-11.md)（ADR-061～064）。第一至三期已于 2026-11-28 上线，2026-11-29 完成第二、三期验收与新壳（0.3.11）的 Mac、Windows 导出验收并归档。第四期（交互拍、性格报告、社交）没有排期。
- **长剧情画布**（2026-11-29）：分支全靠选项跳转的长剧情在剧情分支画布上排成楼梯（P-113）。布局改为选择线参与、算法单源，长卷默认横向浏览并加概览条，「自动布局」分两档（ADR-065）。回廊的分章画卷与「第几幕」随之变化，通用壳升到 0.3.12（已盖章，待 Shell Release）。已经存成楼梯的线上作品要在画布上点「自动布局 → 全部重排」再保存、重新发布，回廊才会跟着变。
- **已导出的 App**（2026-11-29）：导出 App 只能靠重新导出拿到新壳的修复。通用壳 0.3.11 之前导出的作品（《上元灯楼》v5、《海底两万里》v3、三份《雨停之前》等，导出记录在 `c_export_jobs`）还没重新导出；公开作品重导会改变玩家下载到的包，先问用户。

## 技术栈速览

pnpm + Turborepo monorepo；NestJS（Fastify）API；Next.js 15 单站点（公开区 / `/create` / `/admin`）；Postgres 17 + Drizzle；pg-boss 队列；纯 TS 运行时引擎；Flutter 导出播放器。详见 [architecture/overview.md](architecture/overview.md)。

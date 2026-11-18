# LibTV 集成调研

> 2026-09-03。信息源:用户提供的两份飞书文档(使用指南 + CLI 指南,正文需登录,拿到目录与开头)、官方 GitHub 仓库 libtv-labs/libtv-skills 源码(已克隆到 tmp/libtv-skill/,tmp 可随时清空)。候选角色:千幕的影音生成后端 #1。

## LibTV 是什么

LiblibAI 出品的 AI 视频创作平台,同时面向人类创作者(无限画布)和 Agent(OpenAPI)。后端聚合顶级模型:Seedance 2.0、Kling 3.0/O3、Wan 2.6、NanoBanana、Midjourney、Seedream 5.0。

## CLI 实际接口(源码确认)

本质是 5 个 Python 脚本包装 REST API(默认 `https://im.liblib.tv`),Bearer 鉴权(LIBTV_ACCESS_KEY):

- `POST /openapi/session` — 创建会话/发自然语言消息(生图、生视频、编辑指令)
- `GET /openapi/session/{id}?afterSeq=N` — 增量轮询消息,结果 URL 在 assistant 消息里
- `POST /openapi/session/change-project` — 切换 accessKey 绑定的项目
- 上传文件到 OSS(仅图/视频,<200MB),下载结果批量到本地
- 画布地址:`https://www.liblib.tv/canvas?projectId={uuid}`(人类手动编辑入口)

**接口形态是「自然语言会话」,不是结构化任务 API**:调用方只传话,后端 Agent 负责拆任务、选模型、写 prompt、编排工作流(SKILL.md 明确禁止调用方自己做 prompt 工程)。

## 与千幕三层内容模型的映射

| 千幕概念 | LibTV 能力 |
|----------|-----------|
| 设定集·视觉锚点 | 角色设定图、角色三视图生成 |
| 分镜剧本生成 | 分镜/故事板设计、九宫格/25宫格连贯分镜、剧情推演、调度故事板 |
| 需求 2 交互式微调 | 片段重拍、元素替换、局部修改、镜头调整、风格迁移、智能续写 |
| 人类手工编辑兜底 | 无限画布(projectUrl),创作流程:剧本→分镜→镜头→剪辑 |
| 其他 | 5min 长视频直出、逐帧拉片、人声/背景音分离、导演台(运镜/角色轨迹)、多机位九宫格 |

## 三个关键风险(待与 Liblib 确认)

1. **NL 会话 vs 结构化 DSL**:我们需双向翻译(分镜 DSL → 自然语言指令;结果 URL → 资产绑定)。模型选择/seed/参数被后端隐藏 → 原「provenance(model/seed)」设计降级为「会话消息 + 请求文本 + 参考图」。可复现性/一致性弱,一致性改为**以参考图为主**(图生视频/角色参考),prompt 片段为辅——这反而更强,需更新 dsl-design 的设定集原则。
2. **单 key 单项目绑定**:change_project 是全局切换(服务端 Redis 缓存),为个人 Agent 设计,非多租户 SaaS 形态。平台化需要:子 key/按用户隔离、并发、配额、计费归属——必须谈 partner/企业 API。
3. **商用条款**:生成内容的商用授权(付费游戏、Steam 独立包)、计价模型、限流、审核责任划分、资产转存(他们的 OSS → 我们资产系统)的权利。

## 结论与架构对策

采纳适配器模式:千幕生成层定义自己的 GenerationProvider 接口,LibTV 是适配器 #1;两 DSL + 设定集仍是唯一事实源,其他后端(可灵/即梦 API 直连、自建 Wan)可替换。下一步 spike:拿 access key 实测 ①角色设定图生成 ②单镜头图生视频 ③会话内重拍指令,顺带确认并发与多项目行为。

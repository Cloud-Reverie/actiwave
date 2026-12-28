# AI 生成

> 现状说明。历史方案（2026-09 的 agent MVP 规划）已归档于 [archive/plans/agents-mvp-plan-2026-09.md](../archive/plans/agents-mvp-plan-2026-09.md)。相关决策：ADR-019～ADR-022、ADR-024、ADR-026、ADR-027、ADR-029～ADR-033、ADR-038、ADR-042、ADR-053（T7）。

## 两条执行路径

| 类型 | 在哪执行 | 怎么返回 | 例子 |
| --- | --- | --- | --- |
| 文本（LLM） | server 进程内，`/api/creator/projects/:id/ai/:skill`、新建向导与作品主题接口 | SSE 流式或一次性返回 | 简介扩写、视频提示词、新建向导三段、作品主题 |
| 图片、视频 | agent worker，经 pg-boss 队列 | 资产状态轮询（任务队列页） | 人物、场景、物品的设定图，拍首帧，拍视频 |

文本生成受进程内信号量限制：全站同时最多 4 个，排队超过 30 秒返回 429（`common/generation-stream.ts`）。这是已知瓶颈。

## Skill

Skill（技能）是一项生成能力的代码定义：技能清单（键、显示名、类别、模态、有没有创作者选择器）在 `packages/db/src/skills.ts`，文本技能的输入变量、提示词模板、输出格式、可选的推理力度（`effort`）与附图（`images(input)`）在 `apps/server/src/modules/llm/skills.ts`。后台「技能」页给每个技能配有序的模型列表和默认模型、是否允许创作者选择、文本技能的最多输出与温度，并可按字段覆盖提示词（空 = 代码默认），ADR-083。

**附图**：消息内容可以是文字与图片片段（`ContentPart`）。只有声明 `capabilities().vision` 的渠道接受图片；skill 在渠道不支持看图时去掉附图并返回 `imagesUsed: false`，不让渠道报错。

**JSON 产物**：渠道声明 `structuredOutput` 时（anthropic）按 zod schema 走结构化输出；否则在提示词里约束并从回复中抽取 JSON（`generateStructured`）。

| Skill | 用途 |
| --- | --- |
| `codex.entity.{character,scene,item}.profile.expand` | 设定卡简介扩写 |
| `codex.entity.{character,scene,item}.imageset.generate` | 设定图（人物的定妆照、头像和四个朝向，场景的定场图，物品和其他的本体图，ADR-098） |
| `codex.entity.imageprompt` | AI 写设定图的画面提示词（`POST /api/creator/projects/:id/codex/:slug/prompt-write`），写好由服务端存到这一格 |
| `shot.beat.videoprompt` / `shot.beat.imageprompt` | AI 写拍的视频提示词 / AI 图片节点的画面提示词（ADR-080「提示词」）：读本拍、导演意图、上一拍、画风、出场设定（外观和设定分开给），输出正文，可带创作者的草稿做润色、带小秘书转来的写法要求；视频提示词还读这一拍生成时会带哪些图（首帧、尾帧、参考图），参考图使用规则只在带参考图时写（ADR-026 补充 2026-12-23）；服务端写回内容。两个技能共用创作者的模型选择器（自选开关看 `videoprompt`） |
| `wizard.polish` / `wizard.design` / `wizard.story.shots` / `wizard.story.endings` | 新建向导：润色、世界观定稿、前段剧情、结局 |
| `work.theme` | 作品主题：读简介、画风、结局与封面/场景图，给 3 套主题候选（`POST /api/creator/projects/:id/ai/theme`，同步调用；三个方向〔正统 / 取色 / 反差〕并行各调一次、各写一套，P-93）。当前的默认模型不收图片；换成多模态模型前先完成 ADR-055 任务化，否则带图调用可能超过 Cloudflare 100 秒上限、计费后丢结果 |
| `codex.bio` / `work.codexLabels` / `ending.hint` / `ending.echoes` | 图鉴与结局文字的 AI 起草（ADR-063 C4、C7，`POST /api/creator/projects/:id/ai/{codex-entry,codex-labels,ending-hint,echoes}`，同步调用、不写库）：回响按结局内容、走到这个结局的选法与候选说话人（本线主角、结局里出场的人物在前，每人带设定与剧情片段，最多 6 人）起草一到三句人物自白，说话人不在候选里就丢掉、每人一条；图鉴条目的头衔或类别、一句介绍与图鉴介绍（参考设定与该实体出场的剧情片段，最多 10 段）；三套图鉴名称；结局提示、关键选择所在分镜与基调。上下文在 `modules/drafts/drafts.context.ts` 组装（纯函数）；有章节路线的线，回响的上下文写明走到这个结局时哪些章不一定去过（ADR-097）；关键选择候选来自路径分析（`analyzePaths` 的 `optionReach`）里能走到这个结局的选项，模型给的分镜不在候选里就丢掉；各项长度在服务端截断。 |
| `chapter.recap` | 章节结算的 AI 起草（ADR-064 E3，`POST /api/creator/projects/:id/ai/recap`，同步调用、不写库）：按本章各幕（标题、简介、内容节选、进入时与各选项改了哪些变量）、变量声明（本章改过的在前）与本章出场的人物（各线主角排最后并标出，本章没人出场时退回全作品）起草完成事件与 3～6 句评语，评语可带条件。说话人不在候选里、条件形状不对、引用了没声明的变量或类型不符的评语整条丢掉（留下会变成无条件那条，意思就反了），返回里报丢了几条；完成事件截到 60 字、台词截到 120 字。上下文在 `drafts.context.ts`（`chapterText`、`chapterScenes`、`variableLines`、`recapSpeakers`）。本章在章节路线上时（ADR-097）不写「第几章」，改写玩家可能刚从哪几章过来、哪些章不一定去过，评语条件可以写「去过某一章」 |
| `work.translate` | 作品内容翻译（ADR-074 第 2 期，`POST /api/creator/projects/:id/localizations/:lang/ai`，同步调用、**写库**）：一次只译一批并存进 `c_localizations`（`origin=ai`、未确认），返回还剩几条，创作端发布页「AI 一键翻译」反复调用直到译完，可中途停下、下次接着译。先译名字（作品名、设定集名字与别称、临时说话人）做词表，之后正文每批至多 40 条、约 1000 字原文，提示词带作品名与简介、词表（原文 → 译名）和每条的位置（所属分镜、章节或设定集条目）与长度上限；原文的 `@名字` 写成 `@{名字}` 给模型，译文漏了记号但写出了该实体的译名时自动包回去。人写的或确认过的译文不动，AI 译的原文改了会重译；同一作品同一语言同时只跑一轮（409）。纯函数在 `modules/projects/localization-ai.ts` |
| `shot.beat.frame` | 拍首帧图片、AI 图片节点 |
| `storyline.backdrop` | 剧情线画卷背景（ADR-063 C9，`POST /api/creator/projects/:id/storylines/:slug/backdrop`，`{ orientation: landscape \| portrait, note? }`）：服务端按作品画风、本线各幕简介（从开始顺着连线排）与拍描述里出现的地点拼提示词（`backdrop-prompt.ts`，不调模型改写，构图要求沿用纹样包全景：远景长卷、中间一条留白放节点、低对比、不出文字与人物），横版 2048×576、竖版 576×2048 建一张图片任务。完成后创作端预览，作者点「用这张」才采纳并设为背景；采纳后素材库里叫「画卷背景·线名·横版/竖版」。章节画卷背景（ADR-064 E7，`POST /api/creator/projects/:id/chapters/:chapterId/backdrop`，同一请求体与技能）：章节须已保存，提示词开头写「第 N 章「章名」」、带本章题记，经过与地点换成归这一章的分镜（各条线按连线顺序合起来排，不在线上的放最后）；`provenance` 记 `chapter`、`chapterTitle`，采纳后叫「画卷背景·章名·横版/竖版」，设为本章背景要随「保存章节」写入。选路页的地图底图（ADR-097，`POST /api/creator/projects/:id/storylines/:slug/route-map`，`{ note? }`，同一个技能）：提示词由 `route-map-prompt.ts` 按画风、路线上各章的地点拼，要一张没有文字和人物的俯瞰图；`provenance.purpose` 记 `route-map`，采纳后叫「选路页地图·线名」，设为底图随路线一起保存 |
| `video.beat` | 拍视频：有首帧时图生视频（可带尾帧、参考图），模型声明 `textOnly` 时也可只用提示词生成（ADR-078） |

## 渠道、模型与技能（管理端）

- **渠道**（`c_ai_channels`，ADR-082）：供应商的一个接入点：协议、接口地址、加密密钥（`APP_SECRET` 派生的 AES 密钥）、结算币种（人民币或美元）。协议有 `minimax`、`anthropic`（Anthropic 兼容接口，官方 SDK，支持看图与结构化输出，接口地址填根地址如 `https://api.anthropic.com`）、`aicloud`（OpenAI 兼容文本模型，如 DeepSeek；视频 Seedance 2.5、MiniMax H3；出图 MiniMax-H3-Image。接口地址填网关根，默认 `https://aicloud-api.jdocloud.com`；MiniMax-H3-Image 目前不在这个网关上，手册给的是另一个地址，见下）和 `mock`。地址和密钥可就地修改，对在途任务立刻生效。调用遇到 429、5xx、网络错误或超时记一次失败，连续 3 次进入冷却（2 分钟起翻倍、最多 15 分钟），冷却中不受理新调用。后台 `/admin/llm/channels`。
- **模型**（`c_ai_models`）：以**标识**（如 `minimax-h3`）为主键，作品里存标识。绑一个渠道和上游模型名；同一个上游模型接两个渠道就是两个模型。成本价是统一价目表（`packages/db/src/price.ts`：计价单位 + 单价或按档的单价，渠道币种的微元），**没配价的模型不能建**；显式 0 表示免费。视频按分辨率分档（每秒或每百万视频 token）或按时长分档（每条，落到不短于时长的那一档）；档位来自适配器声明的分辨率与时长。按 token 计价的模型受理时按时长、分辨率与帧率估 token 预占，结算按供应商回报的实际 token。开放范围：创作者可选、仅限技能内部、下线；作品里点名的模型下线后不回退，受理时拒绝并请创作者另选。后台 `/admin/llm/models`。
- **视频能力**：适配器的 `capabilities()` 声明时长、分辨率、比例、首尾帧、参考图与 `textOnly`（能否只用提示词生成）。受理时时长按模型范围取整（`snapVideoDuration`），没有首帧的请求统一按 16:9 出片（`NO_FRAME_RATIO`），模型不支持只用提示词时在受理处就拒绝。能力按供应商文档声明，接真实渠道后用 `scripts/check-video-channels.mjs` 核对（会真的生成、要付费，默认只列出要跑的用例，加 `--yes` 才执行；密钥从环境变量读，输出里遮掉），结果存为 `packages/generation/fixtures/video-channels/` 的样本，结算测试用它核对计费（ADR-078）。
- **技能**（`c_ai_skill_settings`、`c_ai_skill_models`，ADR-083）：每个技能一个有序模型列表和默认模型，每次调用实时读取，改动无需重启。调用顺序是默认模型在前、其余按列表顺序；受理时挑第一个能用的（没下线、渠道启用、没在冷却）。调用时渠道明确没收下请求（连不上、429、5xx）就换下一个，按新模型重新计价；图片、视频、配音只换到支持这次参数的模型（`supportsRequest`）；超时、4xx 不换；创作者点名的模型不换。创作者的选择器只列技能列表里的：默认排第一，再是开放给创作者的（技能允许自选时）。后台 `/admin/llm/skills`。

新增供应商：在 `packages/llm` 或 `packages/generation` 实现适配器（含 `capabilities()` 能力声明），在工厂函数加分支，再在管理端新增渠道时选对应协议。

## 一致性锚点

生成图片和视频时，提示词由三部分拼装：项目画风（`style.prompt`）、被 `@` 引用实体的视觉描述与参考图（定妆照/定场图作为 subject reference）、本拍分镜信息。见 ADR-026、ADR-029。

定妆照（ADR-056）：人物卡的 `visual.anchor` 是全片引用这个人物时的唯一参考，独立于 `visual.slots` 里的头像和四个朝向。首帧与视频引用人物时优先取定妆照，没有时取首个主图槽位（`characterRefOf`）；首帧是否带参考看景别（`frameReferencePlan`，见 P-88）。

设定图（ADR-098）：一个条目能出哪几张图、多大、一轮几张写在 `@actiwave/dsl` 的 `CODEX_IMAGE_SLOTS`，定妆照当成 `anchor` 这一格。

- 出图：`POST …/codex/images`（`{ idempotencyKey, items: [{ entity, slot }], preview? }`）。出一轮、补几个角度、一次给多个人物定长相都走它；`preview` 只返回每格能不能出、约多少点。一张图一个素材，`provenance` 记 `entitySlug`、`slot`、`batchKey`（一批就是一轮）和 `candidate`。
- 用上：这一格还空着时，先出好的那张在出图成功的事务里写进设定（`pickFirstImage`）；已经有图的不替换。换图、从资产库选、撤销都是 `PUT …/codex/:slug/slots`（`{ baseRevision, slot, assetId, variant? }`），带 `variant` 的是以前的图组里的一张。
- 出图设置：`visual.gen[格子]` 存提示词、模型、一轮几张。提示词没改过就跟随档案，按后台模板现拼（`codex-image-prompt.ts`）。
- 其他角度都以定妆照作主体参考，并要求与参考图是同一个人；没有定妆照、或模型不收参考图时不受理。
- 看图：`GET …/codex/:slug/images` 返回各格的设置、出过的各轮，以及哪些分镜照着它画。

## 对白配音（ADR-058）

- 适配器：`packages/generation` 的 `SpeechGenerator`，首家 MiniMax `POST /v1/t2a_v2`（模型如 `speech-02-hd`，返回十六进制 mp3，时长取 `extra_info.audio_length`，计费字符取 `usage_characters`）；mock 返回静音帧。
- 音色 id 带供应商前缀：`minimax:<voice_id>`，`parseVoiceRef` 解析；不符合格式的旧描述文字按「未设置」处理。人物音色在实体卡 `audio.voice`，旁白音色在作品 `narrator_voice`。
- 受理：`POST /api/creator/projects/:id/shots/:shotId/voices`（逐句 `{beatId, lineIndex}`）按已保存的分镜取台词，每句一个 `kind=audio` 资产，同一事务受理；有一句缺音色就整批拒绝。结局的回响（ADR-063 C7）走 `POST …/shots/:shotId/echo-voices`（`{echoes: [序号]}`），用说话人实体的音色，资产 `provenance` 记 `echo` 序号而不是拍与行，其余相同。章节结算的评语（ADR-064 E3）走 `POST …/chapters/:chapterId/recap-voices`（`{quotes: [序号]}`），按已保存的章节取台词，`provenance` 记 `chapter` 与 `quote`。试听走 `POST …/voice-preview`，同一技能、固定台词。技能键 `tts.dialogue`。
- 执行：走 `asset.generate` 队列，agent 按资产 kind 分派。音频先以 data URL 写进执行结果以触发结算，落盘为 mp3 后在终态清空地址，执行记录不长期保存音频字节；时长写进资产 `provenance.durationMs`。
- 计价：音频模型的 `pricePromptMilli` 表示「每千字符」单价，按实际计费字符结算；未配时退回 `pricePerCallMilli` 按次计价。
- 挂载：采纳后在对白行（或回响、评语那一条）写 `voice: { asset, text }`，`text` 是生成时的台词。台词改过与 `text` 不一致时，播放数据不下发这一句，配音面板标「需要重新配音」。
- 译文配音（ADR-074 第 4 期）：`POST /api/creator/projects/:id/localizations/:lang/voices`（`{keys: [条目位置]}`，一次至多 100 句）用这种语言音色表（`c_localizations` 里 `kind=voice` 的 `voice/<实体 id>`、`voice/narrator`）里说话人的音色念当前译文（`@{名字}` 念成这种语言的名字），同一技能、计费与整批受理；资产 `provenance` 记 `lang` 与 `l10nKey`。受理时就在译文行的 `voice` 列写 `{ asset, text }`（`text` 是生成时的译文），生成好后翻译页调 `POST …/localizations/:lang/voices/settle` 把就绪的音频采纳进作品。试听按音色的语言念（`voicePreviewText`）。

## 视频自带的人声（ADR-101）

- 出视频时能带声音的模型（能力表 `audio`）默认带：Seedance 传 `generate_audio: true`，H3 一直带、网关不收这个字段，海螺没有声音。
- 听写：视频采纳或上传后，server 排队调工具箱 `GET /speech/tokens?key=`，结果 `{ ms, tokens: [[字, 毫秒], …] }` 存成 JSON 挂在资产的 `speech` 槽位（`assets/video-speech.ts`）。没有声音、没人说话也存一份空的。没配 `TOOLBOX_URL` 或工具箱不在时跳过。
- 对台词：组装播放包时按拼音把听到的字和这一拍的台词对齐（`projects/line-cues.ts`），对得上的拍带 `lineCues`；带人声的语言版本视频用译文另对一次。
- 重跑听写：删掉资产的 `speech` 槽位，下次打开试玩或发布时会补。

## 任务、计量与预算

- 受理、租约、恢复和费用身份：[protocols/task.md](../protocols/task.md)。
- 预算预占与结算：[protocols/budget.md](../protocols/budget.md)。默认 **shadow** 模式只记录超额、不拦截；需在 `/admin/llm/usage/fuse`(平台保险丝)显式切到 enforce。点数、套餐与额度池见 ADR-085。
- 图片 worker 并发：同时处理 `AGENT_IMAGE_TEAM_SIZE` 个图片任务（默认 2），一张图一个任务，约等于同时在途的生图请求数，按渠道配额调整。`AGENT_IMAGE_SLOT_CONCURRENCY`（默认 3）只管以前一个任务出几张的图组，新的出图不再这样建任务。生产在服务器 `.env` 设置，`docker-compose.prod.yml` 传给 agent；server 也读 `AGENT_IMAGE_TEAM_SIZE`，用来估排队时间。
- 排队位置与预计时间：任务列表对排队中和生成中的任务给出「前面还有几个」和预计时间（`assets/queue-eta.ts`）。位置按全平台同类任务的创建顺序数；常规耗时取最近 20 个完成任务的生成耗时中位数，从执行的 `started_at`（worker 首次领取，`claimExecution` 写入）算到最后一次执行更新，不含排队。没有历史数据时只给位置。
- 预算默认额度（无配置时）：平台每日 50 元、每人每日 5 元（`LLM_PLATFORM_DAILY_MILLI`、`LLM_USER_DAILY_MILLI`，单位毫元）。

## 已知问题

- 配音只有 MiniMax 一家供应商，且生产接的是国内站；出海需换国际站或海外供应商。视频另有 aicloud。
- 出图除 MiniMax image-01 外有 aicloud 的 MiniMax-H3-Image（`/v1/images/generations`，带人物参考走 `/v1/images/edits`，收 data URL）。2026-12-18 实测 `aicloud-api.jdocloud.com` 上没有图片接口、模型列表里也没有它；手册的接口地址是 `https://token.ai-dev.jidouauto.com`，要用就单独建一个 aicloud 渠道填这个地址和对应的 key。它返回的图片链接在国内对象存储,从海外服务器下载很慢,产物下载因此单独放宽限时(P-136),并可以配新加坡中转代下(ADR-081)。
- 没有 BGM、音效生成（对白配音见上文「对白配音」）。分镜 BGM 目前由创作者上传音频（mp3 / m4a / ogg，20MB 以内，按文件头核对格式）后在分镜信息里选用。
- 文本生成全站 4 个并发槽。

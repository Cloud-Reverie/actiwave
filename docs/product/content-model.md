# 内容模型（剧本 DSL）

> 权威定义：`packages/dsl/src/types.ts`（zod，`SCHEMA_VERSION = 1`），校验在 `validate.ts`，旧数据归一化在 `normalize.ts`。本文是它的说明，二者不一致时以代码为准。历史讨论见 [ADR-015](../adr/ADR-015.md)、[ADR-018](../adr/ADR-018.md)、[ADR-023](../adr/ADR-023.md)、[ADR-028](../adr/ADR-028.md)、[ADR-039](../adr/ADR-039.md)。

## 结构

一个作品（`Project`）由三层内容组成：

```
Project
├─ meta / premise（叙事根）/ style（画风锚点）/ variables（玩法变量）
├─ codex: EntityCard[]        设定集：人物、场景、物品、自定义
├─ selection?: 选角卡          开局选择以谁的视角进入哪条剧情线
├─ storylines: Storyline[]    剧情线，每条一张分支图（Graph）
└─ shots: Shot[]              分镜，项目级平铺，可被多条线引用
```

稳定 ID：实体、节点、分镜、选项用 slug（`^[a-z][a-z0-9_-]{1,63}$`）；变量 key 用 camelCase。

## 设定集（EntityCard）

| 字段 | 含义 |
| --- | --- |
| `type` | `character` / `scene` / `item` / `custom` |
| `profile` | 叙事锚点（人设、性格、口吻），生成剧情时自动注入 |
| `visual.prompt` + `visual.slots[]` | 视觉锚点；`visual.prompt` 在页面上叫「外观描述」，出设定图时填了就只用它（截 500 字），不再带简介，没填才截取简介前 300 字；人物的定妆照在 `visual.anchor`；`visual.gen` 是各张图的出图设置（提示词、模型、一轮几张，ADR-098），不进发布的源快照；槽位开放，推荐模板见 `VISUAL_SLOT_TEMPLATES`（人物：`portrait`、`full_front`、`full_back`、`full_left`、`full_right`；场景：`establishing`；物品/自定义：`main`） |
| `text`、`audio` | 开放的文本设定。其中人物的 `identity` / `age` / `personality` / `quote`（身份、年龄、性格、经典台词）和场景的 `location` / `kind` / `keywords`（位置、类型、设计关键词）是「人物与场景」页上的结构化字段（字段表见 `@actiwave/dsl` 的 `ENTITY_FACT_FIELDS`）：AI 写台词、小传、扩写简介时全部参考，生成画面只取身份、年龄、位置、类型、关键词；其他键原样保留。`audio.voice` 为配音音色 id（`minimax:<voice_id>`，ADR-058），环境声仍是占位。旁白音色存在作品上（`narratorVoice`） |
| `player` | 图鉴资料（ADR-063）：`visible`（缺省进图鉴；`false` 不进图鉴也不高亮）、`announce`（缺省开出场卡与收录提示）、`title` 头衔 ≤ 20 字、`intro` 一句介绍 ≤ 40 字、`bio` 小传 ≤ 600 字、`aliases` 别称至多 5 个（字幕里也算提到）、`related` 相关条目（须是设定集里的其他实体，剧本文件里写名称，改编时重映射）。发布与试玩组装时每个实体都带上补齐缺省的图鉴段（`PlayEntity.player`），发布包有这一段才启用图鉴；收录由已看过的拍推出（在场或在玩家看到的文字里被提到，名字与别称少于 2 个字的不参与文字匹配），不另存进度。创作端在「人物与场景」页的「图鉴」一栏里编辑，改了自动保存 |

注意：早期种子数据里有 `front`、`side`、`expression_*` 等旧槽位名，界面会原样显示英文 key。

## 分支图（Graph）

- 节点：`start`（唯一）、`shot`（引用一个分镜）、`ending`（也是完整分镜，但不能有出边）。
- 边：`from → to`，可带 `guard` 条件树（`all` / `any` / `not` 嵌套，叶子是 `{var, op, value, entity?}`）。同源多条边按数组顺序求值，第一条满足的通行；无守卫的边恒真，应放最后作兜底。
- 同一分镜被多条线引用即"镜象"，只用于与视角无关的内容；视角不同的内容写成各线自己的分镜。

## 分镜（Shot）与拍（Beat）

| 层级 | 字段 |
| --- | --- |
| Shot | `title`、`intent`（导演意图）、`summary?`（面向玩家的一两句简介，≤ 200 字，剧情回廊详情卡用，ADR-053）、`ending?`（结局信息，只对结局节点引用的分镜生效，ADR-063：`tone` 基调 `good` / `neutral` / `bad`、`hint` 结局提示 ≤ 60 字、`hintShot` 关键选择所在分镜，须在结局所在的某条剧情流里从开始可达，沿图边与选项 `goto` 算；改编时随分镜 id 重映射）、`echoes?`（回响，ADR-063 C7，只对结局节点引用的分镜生效：1～3 条 `{speaker, text, voice?}`，`speaker` 须是人物实体，`text` ≤ 120 字，`voice` 结构同对白配音 `{asset, text}`，台词与配音原文不一致时不播；改编时说话人随实体重映射、配音资产随源快照复制）、`chapter?`（所属章节，ADR-064，指向作品的 `chapters` 里的 id；结局信息另有 `ending.recap?`，写 `false` 时这个结局之后不出本章结算）、`beats[]`（≥1）、`choices[]`、进镜时的 `effects[]`、`bgm?` |
| Beat（分镜表的一行） | `durationMs`、`description`（情节描述）、`shotSize`（12 种景别）、`cameraMove`（9 种运镜）、`lighting`、`dialogue[]`（`{speaker, text, voice?}`，speaker 为"旁白"或实体名；`voice` 为配音 `{asset, text}`，`text` 记生成时的台词，与当前台词不一致时不播，ADR-058）、`sfx`、`videoprompt?`（视频提示词，`{src: ai|mine, text, sourceHash?, writtenAt}`；没有 = 跟随剧本，生成时现拼；不进发布包，ADR-080）、`transition?`（进入这一拍的画面过渡：`fade` 淡入淡出〔缺省〕、`cut` 硬切、`black` 黑场渐亮）、`video?`（本拍视频，ADR-050：`AssetRef` 播该视频资产；`null` 明确不放；缺省沿用该拍最新一段生成好的 AI 视频，拍的视频生成成功就自动采纳，ADR-094。同一条视频可以挂在多个拍上，播放器每进入一拍都从头播，不用另传副本，P-116）、`card?`（人名题卡，ADR-063 C6：`{entity, title?}`，`entity` 须是人物实体，`title` ≤ 20 字、缺省用图鉴头衔；播到这一拍亮一张同出场卡样式的题卡，用于人物再次登场或换头衔的时刻） |

资产引用用 `@实体名` 写在 `description` 和对白里，解析规则见 `MENTION_RE`（含全角标点截断，见 P-58）。

## 双轴锚点

生成时自动注入的上下文分两条轴，从作品到镜头逐层收窄：

| 层级 | 叙事轴（注入 LLM） | 视觉轴（注入图片/视频生成） |
| --- | --- | --- |
| 作品 | `premise`（世界设定、时代、基调、禁忌） | `style.prompt`（画风），可选风格参考图 |
| 实体卡 | `profile`（人设、性格、口吻） | `visual.prompt` + 定妆照、定场图等参考图 |
| 分镜 / 拍 | `intent`（导演意图） | 拍的景别、运镜、光影、情节描述 |

`text` 里的开放设定默认不注入。

## 交互与变量

- `VariableDecl`：`number` / `boolean` / `string`，可选 `min`/`max`；可挂在实体上（如 `顾晚秋.好感度`），运行时键为 `${entity}.${key}`。
- `VarEffect`：`set` 或 `add`（数值按声明范围截断）。
- 剧情线画卷背景 `backdrop?: { landscape: AssetRef; portrait?: AssetRef }`（ADR-063 C9）：剧情回廊的底图，横版 2048×576 必有、竖版 576×2048 可选。属于外观，不在分支图里，和画布排布一样随剧情线单独存（`c_storyboard_maps.backdrop`）；须是本作已采纳、已就绪的图片，正在用作背景的图片不能从素材库删除。剧本导入导出带上（资产不属于目标作品时去掉：横版不在就整个去掉，竖版不在只去掉竖版）；改编时随剧情线复制，资产换成复制出的新资产。
- `ChoiceCard`：锚定本分镜某一拍，该拍播完弹出；2–4 个选项，每个选项有 `effects` 和可选 `goto`（只能跳本线内的分镜）。选项可带出现条件 `condition`（ADR-057，运行时求值）：不满足时按 `lockedDisplay` 置灰（缺省，显示 `lockedHint`）或隐藏。选项可设为问询 `revisit: true`（ADR-063 C5）：选了执行效果，有 `goto` 时跳去那一镜，播完回到同一张卡（不走连线），问过的不再显示；没有 `goto` 时效果生效后直接回到卡上。同一张卡至少要有一个不是问询、也不设出现条件的选项（问完要能离开）。问询跳去的分镜放在本线图里，可以不连线。选择卡可带待机画面 `idle: { clips }`（ADR-063 C8，1～4 段）：每段的来源是本幕某一拍（`{ beat }`，用这一拍正在用的视频）或本作素材库里的视频（`{ asset }`，须已采纳、已就绪），可选区间 `from` / `to`（秒，0～600，两端都写时至少 1 秒；缺省为整段）；选择卡等待期间循环播放。删拍时引用它的片段一起删掉；改编时 `beat` 重映射到新拍，资产随改编复制。

## 选角卡（selection）

1–6 个候选，每个绑定一个人物实体和一条剧情线。有两条及以上剧情线时必须配置，且每条线都必须被绑定，否则校验拦截发布。单主角也可配置（ADR-039）。

## 章节（ADR-064）

作品级有序列表 `chapters?: Chapter[]`（最多 30 章），顺序即章序（第 N 章 = 第 N 项）；分镜经 `Shot.chapter` 归章。没有章节的作品不填，各处表现与以前一致。

- `Chapter`：`id`、`title`（≤ 40 字）、`epigraph?`（题记，≤ 120 字）、`cover?`（回廊章节列表的卷首图，缺省取本章第一幕首帧；创作端可从素材库选，或取本章某一幕的首帧，分支图接口的分镜表为此带 `thumbAsset`）、`backdrop?`（本章画卷背景，结构同剧情线的，优先于剧情线的）、`recap?`（章节结算）。
- `ChapterRecap`：`event`（完成事件，≤ 60 字）与 `quotes`（1～12 句评语）。每句 `{ speaker, text, condition?, voice? }`：`speaker` 须是人物实体，`text` ≤ 120 字，`condition` 结构同选项出现条件，`voice` 同对白配音（台词改过就不播）。结算页按本局变量挑，满足条件的优先、每个说话人一句、最多 3 句。
- 存储：`c_projects.chapters`（JSONB，迁移 0037），随修改作品接口整体写入；保存时校验评语说话人、条件变量与 `@` 引用，卷首图与背景须是本作已采纳、已就绪的图片，配音须是本作已就绪的音频。删掉的章，归它的分镜在同一事务里变成未分章；保存分镜时 `chapter` 须指向本作的章。章节在用的图与配音不能从素材库删除。
- 发布：有章节时，每条剧情线从开始走得到的分镜（沿连线与选项跳转）都要归章，否则拦发布（`chapterCoverageIssues`）；草稿试玩不拦，只在创作端提示。沿连线走回更靠前的章是倒叙，只给警告（`chapterWarnings`）。
- 创作端：剧情画布的「章节」侧栏管理章节，「编辑分镜」里选章；长卷按章画色带、可「只看本章」，倒叙连线标出；发布页提前列出没分章的分镜。每章的「编辑结算」写完成事件与评语（说话人、台词、条件、配音，可 AI 起草），随「保存章节」写入；评语配音按已保存的章节生成。
- 结局分镜的 `ending.recap: false`（工作台结局信息里的「结局后不出本章结算」）：走到这个结局后不出本章结算，用于早期坏结局之类。缺省出。
- 剧本导入导出带上 `project.chapters`（评语说话人与条件里的实体写名称；资产不属于目标作品时去掉）；改编时章节 id、分镜的 `chapter`、评语说话人与资产都换成新作品的。

## 章节路线（ADR-097）

每条剧情线可选一份 `route?: ChapterRoute`，决定章和章之间怎么走；章里面仍是分支图。没有、或 `on: false` 时一章接一章，和以前一样。规则在 `packages/dsl/src/route.ts`，引擎、画布、校验共用。

- `stops`：路线上的站，一章一站。`chapter`；`entry?` 本章从哪一幕开始（缺省由图推断；故事开头那一章总是从「开始」接的那一幕进）；`open?` 前面的章走完几处才开（缺省任意一处，`"all"` 全部，或不小于 2 的数）；`condition?` 开启条件（结构同选项出现条件，每次到选路页重新求值），没到时按 `lockedDisplay` 锁着显示（缺省，带 `lockedHint`）或不显示；`teaser?`、`picture?` 是选路页上的一句话和图；`at?` 是路线图上的位置，`spot?` 是地图式选路页上的位置（占底图宽高的比例；没有就收在角落）。
- `links`：`{ from, to }`，走完 `from` 以后可以去 `to`。`title?` 是选路页的标题。
- `look?`：选路页的样子，`"cards"`（缺省）或 `"map"`。`map?` 是地图的设置：`picture?` 底图（缺省用播放器主题自带的地图，主题也没有时玩家看到卡片）、`here?` 与 `aside?` 两处文字、`legs?` 两站之间怎么弯、`trail: false` 不画走过的路线、`ahead: false` 不显示没连到的地方。`warn: false` 去了会错过别处时不先提醒。三个开关缺省都开，只存关掉的。
- 条件里的「去过某一章」：`{ visited: 章 id, value: true | false }`，和变量条件一样是条件的一个叶子，开启条件、选项出现条件、连线守卫、章节评语都能写。读法是「本局去过这一章没有」。
- 开放、去过、错过都由连线推出，不存。进了一章，排在它前面还没去的章就错过了。
- 本章结束：没有下一幕可去的幕，或无条件接到另一站开头的幕（这种连线在路线打开时不走，留着给关掉以后用）。带守卫的连线、选项跳转去别的章照旧直接走。
- 存储：`c_storyboard_maps.route` + `route_version`（迁移 0061），`PUT /api/creator/projects/:id/graph/route` 整份保存，乐观锁与分支图分开。删章、删幕后不成立的部分在读取时去掉（`cleanRoute`）。
- 一章的来路（`routeArrivals`）：到这一章时可能刚走完哪几章、一定去过哪几章、不一定去过哪几章。走完一章后所有开了的站都能去，所以不能只看连线，要把走法排一遍。小秘书和章节文字的 AI 起草用它。
- 发布：六种走不通会拦（`routeProblems`、`routePlayProblems`），草稿试玩不拦。发布包只带打开了的路线。
- 剧本导入导出带路线（站写章节名），改编时章节与分镜 id 换成新作品的；选路页的标题、一句话和提示都能翻译。

## 存储

单 Postgres，关系表 + JSONB 文档（`c_` 前缀为内容域）：

| 表 | 内容 |
| --- | --- |
| `c_projects` | 作品元数据、premise、画风、variables、selection、revision；作品主题 `theme`（null=凌波）与剧情回廊设置 `gallery`（ADR-053）；图鉴的自定义名称 `codexLabels`（ADR-063 C3：`title` 图鉴名、`character` / `item` / `scene` / `custom` 四个分类名，每项 ≤ 8 字，全空存 null，玩家端没填的项用界面语言的默认名）；章节 `chapters`（ADR-064，null=没有章节） |
| `c_codex_entities` | 实体卡，一行一张 |
| `c_storyboard_maps` | 分支图，主键（project, storyline） |
| `c_shots` | 分镜，一行一个 |
| `c_project_history` | 分支图历史快照 |
| `c_project_versions` | 发布快照：PlayBundle + 可编辑源快照 + 文件清单，只追加 |

编辑并发控制见 [protocols/editing.md](../protocols/editing.md)，发布与改编见 [protocols/publication.md](../protocols/publication.md)。

## 运行时视图（PlayBundle）

发布和草稿试玩时，服务端把以上内容组装为 `PlayBundle`（`packages/runtime-core`）：资产 URL 全部解析好，拍上附带正在用的视频 URL；没有视频的拍附带首帧 `frameUrl`（ADR-094）。ADR-053 起另带可选字段：作品主题 `theme`、回廊设置 `gallery`、每条线的编辑器排布 `storylines[].layout`、分镜首帧 `shots[].thumbUrl`（以及 T6 加入的简介 `summary`、第二期 C1 加入的结局信息 `ending`、C2a 加入的实体图鉴段 `codex[].player`、C3 加入的图鉴自定义名称 `codexLabels`、C7 加入的回响 `shots[].echoes`（`{speaker, text, voice?}`，配音已解析成地址与时长，台词改过的不带）、C9 加入的剧情线画卷背景 `storylines[].backdrop`（`{ landscape, portrait? }` 地址，横版不可用时整条不带）、C8 加入的待机画面 `shots[].idles`（按选择卡 id，`{ clips: { url, from?, to? }[] }`，片段已解析成视频地址，拍没有视频或资产不可用的片段丢掉；选择卡本身不再带 `idle`）、第三期 E1 加入的章节 `chapters`（`{ id, title, epigraph?, coverUrl?, backdrop?, recap? }`，卷首图与背景解析成地址、取法同剧情线背景，评语带原样的 `condition` 与解析好的配音）与分镜所属章节 `shots[].chapter`，没填时不带）；`schemaVersion` 不升，旧包与旧运行时照常工作。运行时与壳层见 [architecture/runtime-and-export.md](../architecture/runtime-and-export.md)。

## 剧本文件（ADR-059）

作品可以整体导出为剧本文件，也可以用剧本文件新建作品或覆盖草稿。格式与校验在 `packages/dsl/src/script.ts`（`exportScript` / `importScript`），服务端接线在 `apps/server/src/modules/projects/script.service.ts`。

```json
{ "format": "actiwave.script", "schemaVersion": 2,
  "project": { "title", "synopsis", "premise", "stylePrompt", "narratorVoice", "coverAssetId", "theme", "gallery", "codexLabels", "variables", "selection", "chapters" },
  "codex": [EntityCard], "storylines": [{ "id", "title", "graph", "layout", "backdrop" }], "shots": [Shot],
  "localizations": [...], "boards": [{ "shot", "board": ShotBoard }] }
```

- 结构与上面各层一一对应，只有两处差别：
  - **实体引用写名称**：变量归属、条件与效果的 `entity`、选角卡的 `character` 写实体名；导入时按名称解析，也认文件里的实体 id。名称重复的实体，导出时退回写 id，导入时用名称引用会报歧义。
  - **id 可省**：实体、分镜、剧情流、拍、选择卡、选项缺 id 时导入自动生成（`ent_`、`shot_`、`line_` 等前缀加随机串）；文件内的互相引用按作者写的 id 解析。导出带全部 id，原样导入后 `@` 引用、跳转、锚点都不变。
- **资产**只按 id 引用，不含文件。不属于目标作品的资产引用被去掉并返回警告（新建作品时全部去掉）。
- **画布板**（分镜改版第 2A 期，ADR-080）：可选的 `boards` 段，每镜只带已连线的部分，不带每拍单独选的模型和分辨率；实体引用写名称。导入时整批替换各分镜的画布板，文件里没有这一段时清空；不属于目标作品的素材连同接它的线去掉；提示词指纹一律去掉。覆盖导入时同名分镜的版本号接着往上涨。
- **版本**：第 2 版随分镜改版第 2B 期启用（拍上提示词换了形状）；第 1 版的文件不能再导入，报错里让用户从作品重新导出。
- **校验**：先查格式头和 id，再逐项 zod 校验，最后 `validateProject`。任何一处错误整体不受理，400 的 `issues` 逐条给出文件位置（如 `shots[0].beats[1].shotSize`）。主题按 `ornamentIssue` 校验；画布排布格式不对只警告并忽略。
- **接口**：`GET /api/creator/projects/:id/script`（`?version=` 导出已发布版本的源快照）、`POST /api/creator/projects/import`（新建）、`PUT /api/creator/projects/:id/script`（覆盖草稿，带 `baseRevision`；设定集、分镜、剧情流整体替换，替换前的剧情流记进历史版本，资产保留）。请求体受 Fastify 默认 1 MB 限制，两部示范作品的剧本约 30～40 KB。
- 设定集与分镜按文件顺序写入（`createdAt` 逐条递增）；剧情流按 slug 排序读出。未导出的平台字段：作品生成默认（`gen_defaults`，ADR-080）和旧的生成设置列（`gen_*`，当前无人使用）、画风参考图 `style_ref_asset_id`、可见性与发布状态。

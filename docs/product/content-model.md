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
| `visual.prompt` + `visual.slots[]` | 视觉锚点；槽位开放，推荐模板见 `VISUAL_SLOT_TEMPLATES`（人物：`portrait`、`full_front`、`full_back`、`full_left`、`full_right`；场景：`establishing`；物品/自定义：`main`） |
| `text`、`audio` | 开放的文本设定；`audio.voice` 为配音音色 id（`minimax:<voice_id>`，ADR-058），环境声仍是占位。旁白音色存在作品上（`narratorVoice`） |

注意：早期种子数据里有 `front`、`side`、`expression_*` 等旧槽位名，界面会原样显示英文 key。

## 分支图（Graph）

- 节点：`start`（唯一）、`shot`（引用一个分镜）、`ending`（也是完整分镜，但不能有出边）。
- 边：`from → to`，可带 `guard` 条件树（`all` / `any` / `not` 嵌套，叶子是 `{var, op, value, entity?}`）。同源多条边按数组顺序求值，第一条满足的通行；无守卫的边恒真，应放最后作兜底。
- 同一分镜被多条线引用即"镜象"，只用于与视角无关的内容；视角不同的内容写成各线自己的分镜。

## 分镜（Shot）与拍（Beat）

| 层级 | 字段 |
| --- | --- |
| Shot | `title`、`intent`（导演意图）、`summary?`（面向玩家的一两句简介，≤ 200 字，剧情回廊详情卡用，ADR-053）、`beats[]`（≥1）、`choices[]`、进镜时的 `effects[]`、`bgm?` |
| Beat（分镜表的一行） | `durationMs`、`description`（情节描述）、`shotSize`（12 种景别）、`cameraMove`（9 种运镜）、`lighting`、`dialogue[]`（`{speaker, text, voice?}`，speaker 为"旁白"或实体名；`voice` 为配音 `{asset, text}`，`text` 记生成时的台词，与当前台词不一致时不播，ADR-058）、`sfx`、`videoprompt?`（视频提示词快照）、`transition?`（进入这一拍的画面过渡：`fade` 淡入淡出〔缺省〕、`cut` 硬切、`black` 黑场渐亮）、`video?`（本拍视频，ADR-050：`AssetRef` 播该视频资产；`null` 明确不放；缺省沿用该拍最新已采纳的 AI 视频） |

资产引用用 `@实体名` 写在 `description` 和对白里，解析规则见 `MENTION_RE`（含全角标点截断，见 P-58）。

## 双轴锚点

生成时自动注入的上下文分两条轴，从作品到镜头逐层收窄：

| 层级 | 叙事轴（注入 LLM） | 视觉轴（注入图片/视频生成） |
| --- | --- | --- |
| 作品 | `premise`（世界设定、时代、基调、禁忌） | `style.prompt`（画风），可选风格参考图 |
| 实体卡 | `profile`（人设、性格、口吻） | `visual.prompt` + 槽位参考图 |
| 分镜 / 拍 | `intent`（导演意图） | 拍的景别、运镜、光影、情节描述 |

`text` 里的开放设定默认不注入。

## 交互与变量

- `VariableDecl`：`number` / `boolean` / `string`，可选 `min`/`max`；可挂在实体上（如 `顾晚秋.好感度`），运行时键为 `${entity}.${key}`。
- `VarEffect`：`set` 或 `add`（数值按声明范围截断）。
- `ChoiceCard`：锚定本分镜某一拍，该拍播完弹出；2–4 个选项，每个选项有 `effects` 和可选 `goto`（只能跳本线内的分镜）。选项的 `condition` 字段为预留，运行时不求值。

## 选角卡（selection）

1–6 个候选，每个绑定一个人物实体和一条剧情线。有两条及以上剧情线时必须配置，且每条线都必须被绑定，否则校验拦截发布。单主角也可配置（ADR-039）。

## 存储

单 Postgres，关系表 + JSONB 文档（`c_` 前缀为内容域）：

| 表 | 内容 |
| --- | --- |
| `c_projects` | 作品元数据、premise、画风、variables、selection、revision；作品主题 `theme`（null=凌波）与剧情回廊设置 `gallery`（ADR-053） |
| `c_codex_entities` | 实体卡，一行一张 |
| `c_storyboard_maps` | 分支图，主键（project, storyline） |
| `c_shots` | 分镜，一行一个 |
| `c_project_history` | 分支图历史快照 |
| `c_project_versions` | 发布快照：PlayBundle + 可编辑源快照 + 文件清单，只追加 |

编辑并发控制见 [protocols/editing.md](../protocols/editing.md)，发布与改编见 [protocols/publication.md](../protocols/publication.md)。

## 运行时视图（PlayBundle）

发布和草稿试玩时，服务端把以上内容组装为 `PlayBundle`（`packages/runtime-core`）：资产 URL 全部解析好，拍上附带已采纳的视频 URL。ADR-053 起另带可选字段：作品主题 `theme`、回廊设置 `gallery`、每条线的编辑器排布 `storylines[].layout`、分镜首帧 `shots[].thumbUrl`（以及 T6 加入的简介 `summary`）；`schemaVersion` 不升，旧包与旧运行时照常工作。运行时与壳层见 [architecture/runtime-and-export.md](../architecture/runtime-and-export.md)。

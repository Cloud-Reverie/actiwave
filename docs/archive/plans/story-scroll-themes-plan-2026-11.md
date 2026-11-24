# 剧情长卷与作品主题 · 技术改造方案

版本 0.3 · 2026-11-24 · 状态：已完成并归档（T0–T7、T9 已部署测试机；T8 首批 8 套已上线，其余文化主题按设计体系 §10.7 持续推进）

- 依据：[ADR-053](../../adr/ADR-053.md)、[剧情长卷与作品主题 · 设计规格](story-scroll-and-themes-spec-2026-11.md)。
- 代码基线：`main 1d6b2ce`。

方案分两部分：第 1–2 节是**架构调整**（现状差距、模块划分、数据与接口），第 3–5 节是**执行计划**（阶段、依赖、风险、验收）。完成后，本文移入 `archive/plans/`，现状写回 `architecture/` 与 `design/`。

## 1. 现状与差距

| 当前事实 | 对改造的影响 |
| --- | --- |
| 分支图画布 `apps/web/app/create/projects/[id]/graph/`：`page.tsx` 1,597 行，节点类型 `start / shot / ending`，边类型 `guard`，选择线用 `edge-path.ts` 的分类贝塞尔（ADR-023），背景有 `LayerBands` 层级色带 | 交互逻辑（拖拽、连线、守卫编辑、保存与冲突）保留，**只替换节点、边和背景的渲染**；选择线路由改为正交走线，ADR-023 的路径形态需补充说明 |
| 布局常量 `LAYER_GAP = 300`、`SLOT_GAP = 170`，卡片约 230 × 78；坐标存 `c_storyboard_maps.layout`（ADR-016），松手吸附列中心（ADR-040） | 新分镜框 160 × 100，加上名牌与拍点约 160 × 140，能放进现有列距与行距，**已存布局不用迁移** |
| `ShotSummary` 只有 `id / title / intent / revision` | 画面框要首帧缩略图，拍点要每拍的素材状态，需扩展接口 |
| 结局在图里是 `kind: "ending"` 的节点，并对应一个分镜 | 结局章可以直接取该结局分镜的画面，用来区分「缺结局画面」 |
| `tokens.css`：根与 `workbench` 浅色，`canvas`、`player` 深色；`CreateShell` 对 `/graph` 设 `data-surface="canvas"` | 规格要求平台层永远浅色，`/graph` 的外壳与资产栏改回 `workbench`，舞台内部另用内容层变量 |
| 各页样式约 140 处硬编码颜色，TSX 内联约 26 处 | 不清理，氛围档覆盖不完整，必须先做 |
| 访问令牌在 localStorage，作品页全部是客户端组件 | 服务端拿不到私有作品数据，**无法在 SSR 注入主题**。改为随首个数据请求下发主题，数据到达前不渲染主题区（各页已有 Loading 态）。规格 §6 相应修订 |
| `c_projects` 没有主题字段；`assemblePlayBundle` 只给 `meta.title / synopsis / coverUrl`；`PlayStoryline` 有 `graph`，没有布局；`PlayShot` 没有缩略图 | 发布包要加主题、回廊设置、布局与缩略图；都做成可选字段，旧包照常播放 |
| 导出（`apps/builder` 的 awpkg）按前缀扫描包内全部站内 URL | 新增的缩略图 URL 会被自动打进导出包，无需改清单 |
| `runtime-core` 的 `EngineState` 只记当前位置与变量，没有走过的幕、达成的结局；存档 `SaveStorage` 单槽，云存档表 `c_cloud_saves(user, project, slot)` | 剧情回廊需要独立的「游玩进度」记录和每幕的回放点 |
| `runtime-react` 播放器样式是一张内联 `styles` 表加窄屏覆盖（`compactOverrides`），不接收主题 | 改为由主题变量生成样式表 |
| `packages/llm` 只有 MiniMax（OpenAI 兼容）适配器，`ChatMessage.content` 只能是字符串；Skill 在 `apps/server/src/modules/llm/skills.ts`，模型由 `c_llm_routes` 路由 | AI 生成主题需要图片输入与可靠的 JSON 输出，要扩展消息结构，并新增 Claude 适配器 |

## 2. 架构调整

### 2.1 模块划分

```
packages/theme        (新, 纯 TS)  主题 schema、预设、配色推导、对比度、纹样包注册表
packages/story-map    (新, 纯 TS)  长卷模型：节点矩形、正交轨道、标签锚点、档位、LR/TB
packages/runtime-core (改)         + 游玩进度与回放点（纯函数）
packages/runtime-react(改)         + scroll/ 长卷绘制组件、剧情回廊；播放器样式主题化
packages/llm          (改)         + 图片消息、AnthropicProvider
packages/db / api     (改)         主题、回廊设置、个人预设、分镜摘要扩展、发布包字段
apps/web              (改)         长卷编辑器、样式面板、作品主题作用域、氛围档
apps/server           (改)         主题读写、AI 生成接口、发布包组装
apps/shell            (验证)       导出 App 复用播放器，无专门改动
```

依赖方向：`theme` 与 `story-map` 只依赖 `zod` 和 `@actiwave/dsl` 的类型。`runtime-react` 依赖这两个包，`web` 与 `server` 再依赖 `runtime-react`。符合「`dsl`、`runtime-core` 保持纯 TS、零框架依赖」的原则。

**为什么新建两个包，而不是塞进已有包：**

- `dsl` 是内容格式，主题和布局不是剧本内容（ADR-016 规定布局不进 DSL）。
- `runtime-core` 是播放状态机，不该承担绘制几何。
- 氛围档页面只需要主题、不需要长卷，所以主题与长卷拆开。
- 两个包的位置属于 ADR-053「实现时确定」的范围，在 ADR-053 追加补充即可，不另开 ADR。

**备选（不推荐）：**

- 合成一个 `@actiwave/scroll` 包：氛围档会无谓引入布局代码。
- 绘制组件另建 `scroll-react` 包：现在只有播放器和编辑器两个使用方，放进 `runtime-react` 的 `scroll/` 子路径即可。等出现第三个使用方再拆。

### 2.2 `@actiwave/theme`

| 导出 | 说明 |
| --- | --- |
| `ThemeSpecSchema`（zod）/ `ThemeSpec` | 规格 §4.1 的字段，`version: 1` |
| `normalizeTheme(input)` | 未知字段丢弃，非法枚举回落默认，缺省取凌波 |
| `PRESETS` | 凌波、鎏金、水墨、霓虹；文化主题在 T8 逐套加入 |
| `deriveScrollTokens(theme)` | 生成内容层语义变量（约 30 个 `--sc-*`：舞台底、画框各层、名牌、拍点、三档轨道、选项点、条件闸、结局章、标签色、字体），已做对比度修正 |
| `deriveAmbientTokens(theme)` | 氛围档覆盖的平台变量：`--wave` 三档、`--grad-brand`、`--bg-abyss`、标题字体，以及 `tokens.css`「语义色 · 主色」一组（`--action`、`--action-hover`、`--on-wave`、`--wave-tint`、`--wave-wash`、`--wave-line*`、`--wave-ink*`、`--wave-glint`、`--on-glint`，T0 引入，见设计体系 §2） |
| `contrast()`、`oklch` 工具 | 自写 OKLCH 换算（约百行），不引入颜色库 |
| `ORNAMENTS` | 纹样包注册表：id → SVG 片段（字符串或 path 数据）与额外枚举值；不依赖 React |

单测覆盖：所有预设正文对比 ≥ 4.5:1；主色避让错误红；非法输入可归一；派生结果稳定（快照）。

### 2.3 `@actiwave/story-map`

```ts
buildScrollModel(input: {
  graph: Graph;
  layout?: LayoutMap;                 // 编辑器 / 发布包里的已存坐标；缺省自动布局
  edgePrefs?: Record<string, EdgePref>;
  orientation: "lr" | "tb";
  focus?: string;                     // 选中或当前所在的分镜
  status: (shotId: string) => NodeStatus; // 编辑：素材状态；玩家：游玩进度
}): ScrollModel                        // nodes / tracks / choiceDots / gates / endings / orphans
```

- **正交路由**：出端口 → 水平 → 圆角 r12 → 垂直 → 圆角 → 水平 → 入端口。同一选项点的出边共用主干；长距离闲置轨道可插入回纹小环。尊重已存的出发与进入方位偏好（ADR-023 的端点拖拽仍然可用）。
- **档位**：从开始到 `focus` 的路径为路线档（多条时取当前剧情线的主路径），`focus` 的出边为出口档，其余为闲置档。
- **竖屏**：`orientation: "tb"` 把列转为行，结局统一落到最底行；编辑器不用，播放器竖屏用。
- **未接入**：从开始走不到的节点单独列出，由使用方决定放进「未接入区」。
- 纯几何、纯函数。现有 `edge-path.ts` 的测试用例迁入本包，作为回归用例。

### 2.4 绘制组件（`runtime-react/scroll`）

- 组件：`ScrollFrame`、`Plaque`、`BeatPips`、`Port`、`ChoiceDot`、`GateMark`、`EndingSeal`、`Track`、`CurrentMarker`、`ScrollBackdrop`、`StoryMapView`。
- 颜色与形状一律读 `--sc-*` 变量，或从主题上下文取纹样。组件不写死颜色，同一套组件服务所有主题。
- `StoryMapView` 是不依赖 React Flow 的只读视图，自带平移、缩放、点选，供剧情回廊用。
- 编辑器在 React Flow 的自定义节点和边里包这些组件，保留 React Flow 的视口、拖拽、连线与选择能力。

### 2.5 Web

**作品主题作用域**

- 新增 `WorkThemeScope`，挂在 `CreateShell`：
  1. 从 `useCreatorProject` 的缓存读主题；
  2. 用 `lib/immersive.ts` 新增的 `themeTierOf(pathname)` 判断档位（`full` / `ambient` / `none`）；
  3. 在主内容容器上设置变量。
- 播放页由播放器自己处理主题（§2.6）。
- `/graph` 与作品结构画布的 `data-surface` 从 `canvas` 改为 `workbench`：外壳、检查器、资产栏回到浅色，舞台容器单独套内容层变量。`canvas` 深色 token 在迁移完成后删除。

**样式**

- 新增 `styles/story-scroll.css`，默认值就是凌波；主题通过内联变量覆盖。
- `canvas.css` 中旧的节点、连线、层级色带样式在 T3 完成后删除。

**长卷编辑器（T3）**

- 替换：`nodeTypes`、`edgeTypes`、背景。
- 新增：舞台左上标题与「切换剧情线」「样式」按钮、未接入区、插入点浮标、底部制作进度条、图例浮层。
- 改样式：检查器的「出口与选项」列表（含兜底出口）。
- 不动：草稿、保存、冲突、自动布局、手机竖屏「大纲」视图（ADR-052）、触屏长按菜单。
- `page.tsx` 只换渲染层。为降低风险，先把节点数据组装（`toFlowNodes`、边构建）抽到 `layout-core.ts` 旁的模块，再替换组件。

**样式面板（T4 / T7）**

- 舞台左上「样式」按钮打开侧板：左侧实时预览，右侧「预设 / 为本作生成 / 微调」三栏。
- 预览直接复用 `StoryMapView` 和当前作品的真实图。
- 「编辑视图 / 玩家视图」切换只换 `status` 函数。

### 2.6 播放器（`runtime-react`）

- `styles` 表改为 `makePlayerStyles(tokens, layout)`，由主题派生。
- 随主题变的：标题画面、选角、对白框、选项、菜单、存读档、结束画面。
- 不随主题变的系统层：横屏提示、加载失败、平台署名。
- 新增 `GalleryScreen`（剧情回廊），入口有三个：标题菜单「剧情回廊」、结束画面、游戏内菜单。
  - 横屏：长卷 + 右侧详情卡 + 底部结局收藏。
  - 竖屏（`usePlayerLayout().portraitPhone`）：TB 长卷 + 底部抽屉。
- 导出 App（`apps/shell`）复用同一播放器，只做验证。

### 2.7 游玩进度与回放点（`runtime-core`）

```ts
interface PlayProgress {
  version: 1;
  visitedShots: string[];
  takenEdges: string[];                       // "from→to"
  endings: { shot: string; at: string }[];
  checkpoints: Record<string, EngineState>;   // 每幕最近一次进入时的状态
}
recordProgress(progress, before: EngineState, after: EngineState): PlayProgress
checkpointFor(progress, bundle, shotId): EngineState | null  // 校验分镜与变量仍有效
```

- 纯函数，在播放器的每次状态推进后调用，不改引擎语义。
- 「从这里重玩」= 用回放点作为读档状态，走现有读档渲染路径。
- 存储：
  - `SaveStorage` 增加可选的 `loadProgress / saveProgress`。
  - Web 存 `actiwave.progress.{projectId}`，**不按发布版本分键**：进度跨版本保留，已删除的分镜忽略，失效的回放点不显示「从这里重玩」。
  - 云同步复用 `c_cloud_saves`，`slot = "progress"`，供作品库 App（ADR-049）使用。

### 2.8 数据与接口

**数据库**（先写 `@actiwave/db` 表定义，再派生契约）：

| 变更 | 说明 |
| --- | --- |
| `c_projects.theme jsonb null` | null 表示凌波，存量作品零迁移 |
| `c_projects.gallery jsonb not null default '{"enabled":true,"spoiler":"hidden"}'` | 剧情回廊开关（默认开启，可在发布页关闭）与剧透档位：`hidden` / `names` / `open` |
| 新表 `c_theme_presets` | 我的预设：`id, owner_id, name, theme jsonb, created_at`（T7） |

**API 契约**（`@actiwave/api`）：

| 变更 | 说明 |
| --- | --- |
| `ProjectDetail` 增加 `theme`、`gallery` | 作品主题随首个请求下发 |
| `ProjectUpdateInput` 增加 `theme?`、`gallery?` | 沿用 revision 乐观锁；服务端用 `normalizeTheme` 归一后存储 |
| `ShotSummary` 增加 `thumbUrl`、`beats: ("video" \| "frame" \| "none")[]` | 服务端批量按素材计算，单次查询，不逐镜请求 |
| `POST /api/creator/projects/:id/ai/theme` | 同步返回 3 套候选与检查结果；走预算预占协议；Casbin 加路由 |
| `GET / POST / DELETE /api/creator/theme-presets` | 个人预设（T7） |

**发布包**（`PlayBundle`，全部可选字段，`SCHEMA_VERSION` 不升）：

| 字段 | 来源 |
| --- | --- |
| `theme?: ThemeSpec` | 发布时的作品主题；缺省按凌波渲染 |
| `gallery?: { enabled, spoiler }` | 回廊开关与剧透档位；缺省视为开启、全隐藏 |
| `storylines[].layout?` | 已存的编辑器坐标，让玩家看到与创作者一致的排布 |
| `shots[].thumbUrl?` | 回廊画面 |
| `shots[].summary?` | 详情卡简介，来自 `Shot.summary`（§2.9） |

主题自身用 `theme.version` 演进：旧运行时会忽略新字段，新运行时对旧主题做归一化。

### 2.9 DSL

给 `Shot` 加可选字段 `summary`：面向玩家的一两句简介，最多 200 字，在分镜编辑页编辑。这是加性字段，旧数据零迁移，`SCHEMA_VERSION` 不升。发布时进入 `shots[].summary`；未填写的分镜，详情卡不显示简介。后续可以让 AI 从对白生成初稿供创作者修改。（2026-11-23 用户确认加入。）

### 2.10 LLM

1. **消息结构**：`ChatMessage.content` 扩展为 `string | ContentPart[]`，其中 `ContentPart = text | image(url | base64)`。provider 声明 `capabilities().vision`。MiniMax 不支持图片，带图请求直接报错，不静默丢图。
2. **`AnthropicProvider`**：
   - 用官方 `@anthropic-ai/sdk` 调 Messages API。
   - 图片用 image 内容块：站内资产公网可达时传 URL，否则由服务端读缩略图后传 base64，单张限制尺寸。
   - JSON 用结构化输出（`output_config.format`，schema 由 `@actiwave/theme` 的 zod 定义转出），不再靠提示词约束加 `stripThink`。
   - 路由默认模型 `claude-opus-5-5`，显式设置 effort。
   - 处理 `stop_reason: "refusal"`，按 SDK 指引启用服务端 fallback。
   - 管理端新增 provider 类型 `anthropic`，密钥沿用现有加密存储（`crypto.ts`）。
3. **Skill `work.theme`**：
   - `format: "json"`。
   - 变量：简介、类型、画风锚点、结局与章节名、想要的感觉、封面基线色板。
   - `SkillDef` 增加可选的 `images(input)`，用来带封面和 3 张场景图。
   - 输出 3 套「部分主题」（色板、形状、纹样包、名称、理由），由服务端归一、推导、修正后返回。
4. **封面取色**：在浏览器用 canvas 读封面缩略图，算出基线色板，作为请求参数传给服务端，免得服务端新增图像依赖。

### 2.11 不变的部分

- 剧本内容格式（只新增可选的 `Shot.summary`）、引擎状态机语义。
- 发布协议：revision、幂等键、版本快照。
- 预算协议、文件引用保护。
- 布局视图态的存储方式（ADR-016）与列吸附（ADR-040）。

### 2.12 需要补的决策记录

- **ADR-053 补充**：两个新包的位置与职责；不做 SSR 注入、改为随数据下发；`PlayBundle` 用可选字段扩展、不升 `SCHEMA_VERSION`；`packages/llm` 引入 `@anthropic-ai/sdk`。
- **ADR-023 补充**：选择线改为正交走线，端点方位拖拽保留。
- **ADR-044 索引备注**：`canvas` 深色表面退役。

## 3. 执行计划

### 3.1 阶段

| 阶段 | 内容 | 产出与验收 | 规模 |
| --- | --- | --- | --- |
| **T0 前置清理** ✅ | ① 样式文件约 270 行、TSX 36 处硬编码颜色改为语义 token；② 新增 `--on-wave` 与主色一组；③ 检查脚本 `pnpm check:colors` 进 CI，禁止 `styles/` 与组件写裸色值（`tokens.css` 除外） | 新增截图矩阵 `e2e/visual-matrix.pw.ts`，30 页 × 桌面与手机在 0.03 阈值下无差异（2026-11-23） | M |
| **T1 核心包** ✅ | `packages/theme`（schema、4 套基础预设、推导、对比度、单测）；`packages/story-map`（正交路由、档位、LR/TB、未接入、迁入 `edge-path` 用例） | 两个包单测通过；纯 TS 无框架依赖 | M |
| **T2 数据与契约** ✅ | 表定义与迁移（`theme`、`gallery`）；`ProjectDetail / Update`；`ShotSummary` 扩展与批量计算；`PlayBundle` 可选字段；`assemblePlayBundle` 组装 | API 测试；旧发布包与旧导出包照常播放 | M |
| **T3 长卷编辑器** ✅ | `runtime-react/scroll` 组件；React Flow 节点与边替换；舞台背景、标题与按钮、未接入区、插入点、进度条、图例；检查器样式；`/graph` 外壳改回浅色 | `ui-acceptance` 在开关开、关两种状态下结果一致（含小屏大纲、长按菜单、触屏操作条）；拖节点、点轨道编辑、插入点手动验证；截图矩阵在开关关闭时无差异（2026-11-23）。取舍见 ADR-053「补充（实现 T3）」 | L |
| **T4 作品主题与预设** ✅ | 样式面板（预设、微调）；主题保存；`WorkThemeScope` 全量与氛围两档；概览与设定集封面横幅；~~发布页标题画面预览~~（顺延 T5）；作品结构画布换主题舞台与配色；删除长卷开关与旧画布 | 四套预设在编辑器、结构画布、概览、设定集、分镜编辑中各验一遍；无主题作品外观不变；对比度推导有单测（2026-11-23） | M |
| **T5 播放器主题化** ✅ | `makePlayerStyles`；标题、选角、对白、选项、菜单、结束画面随主题；系统层不变；导出 App 验证；发布页「玩家看到的标题画面」预览（自 T4 顺延） | 播放 e2e；4 套预设各跑一局；导出包携带主题（2026-11-23） | M |
| **T6 剧情回廊** ✅ | `PlayProgress` 与回放点（含单测）；进度存储与云同步；`GalleryScreen` 横屏与竖屏抽屉；回廊开关（默认开启）与剧透三档设置（发布页）；三个入口（回廊关闭时都不显示）；`Shot.summary` 字段（DSL、分镜编辑页输入框、发布包） | 跨会话进度保留；从回放点重玩；剧透三档；竖屏手机实机检查（2026-11-23；竖屏用模拟视口检查，实机待测试机验收） | L |
| **T7 AI 生成主题** ✅ | `ContentPart` 与 `vision` 能力；`AnthropicProvider` 与管理端 provider 类型；Skill `work.theme`；生成接口（预算预占）；面板「为本作生成」；封面取色；个人预设表与接口 | 用 mock provider 跑通流程；失败时面板退回预设，不阻塞（2026-11-23）。测试机用真实密钥人工验收 3 部作品待配置 anthropic 渠道后进行。取舍见 ADR-053「补充（实现 T7）」 | M |
| **T8 文化主题纹样包**（首批完成） | 纹样包格式；首批 8 套：唐·宫阙、浮世绘、古埃及、哥特彩窗、蒸汽朋克、大航海、未来科技、装饰艺术（2026-11-23 确认），其余滚动推进；每套按规格 §4.5 打磨并核对文化小注 | 每套在完整长卷、回廊横屏与竖屏中验收；资料来源记入纹样包元数据。首批 8 套与格式已完成（2026-11-24，编辑器长卷与剧情回廊横屏已验），逐套打磨与其余 24 套持续进行，见 ADR-053「补充（实现 T8 首批）」 | L，持续 |
| **T9 收尾** ✅ | 设计体系升 v3.0 并入规格；改写 `architecture/runtime-and-export.md`、`architecture/generation.md`；新坑写入 `pitfalls.md`；本文与规格归档 | 文档与代码一致；部署到测试机并通过验收（2026-11-24：设计体系升 v3.0，规格与本文归档） | S |

### 3.2 依赖与并行

```
T0 ──────────────┐
T1 ──┬──> T3 ──> T4 ──> T7
T2 ──┤     │
     └──> T5 ──> T6
T8 依赖 T1 的纹样包格式与 T4 的面板，可与 T5–T7 并行
```

- T1 和 T2 互不依赖，可以同时做。
- T1、T2 完成后，T3（编辑器）与 T5（播放器）可以并行。
- T0 只需在 T4 之前完成，可以穿插进行。

### 3.3 发布节奏

1. **第一批（T0–T4）**：编辑器换上长卷与 4 套预设，工作区氛围档上线。
   - T3 开发期间用本地开关 `actiwave.flags.story-scroll` 切换新旧画布；T4 验收后删除开关和旧样式。
2. **第二批（T5–T6）**：播放器主题化与剧情回廊。玩家端变化要重新发布才生效，可以先在自己的作品上试。
3. **第三批（T7）**：AI 生成主题。管理端路由可以随时关掉，回落到只有预设。
4. **T8**：按套滚动上线，每套单独发布。

每批走 GitHub Actions Deploy，先上测试机验收，提交遵循 conventional commits。

## 4. 风险与对策

| 风险 | 对策 |
| --- | --- |
| `graph/page.tsx` 体量大，改渲染时误伤编辑逻辑 | 先抽出数据组装再换组件；渲染层与逻辑层分两次提交；现有 e2e 作为护栏 |
| 发光、模糊滤镜在大图上卡顿 | 滤镜只用于路线档和当前节点，其余用 CSS 阴影；用 200 节点的样例做性能基线，保证拖拽流畅 |
| 正交路由与端点拖拽交互回退 | 迁入 ADR-023 的用例；手动覆盖左左、右右、对峙回跳等情形 |
| AI 主题可读性差或「出格」 | 只能从枚举与纹样包中选；推导与对比度修正有单测；预览确认后才写入 |
| 主题字段演进导致旧包异常 | `theme.version` 加归一化；运行时遇到未知值回落默认 |
| 进度与回放点跨版本失效 | 回放点校验分镜存在、变量已声明，失效即隐藏「从这里重玩」，不报错 |
| 服务端访问 Claude 的网络与费用 | 预算预占与用量记录沿用现有协议；路由可关；失败只影响「为本作生成」 |
| 资产 URL 不可公网访问 | 服务端读缩略图转 base64，控制单张尺寸与张数 |
| 32 套文化主题拖慢主线 | T8 独立滚动推进，不阻塞 T0–T7 |
| 深色 `canvas` 表面退役影响其他页面 | 全局检索 `data-surface="canvas"` 与 `useSurface()` 的使用方，T3 一并迁移；资产栏与下拉菜单随外壳变浅，单独截图检查 |

## 5. 待确认

1. ~~**`Shot.summary`**~~：已确认加入（2026-11-23），见 §2.9。
2. ~~**剧情回廊默认开启**~~：已确认（2026-11-23）。发布后默认开启，作品可在发布页关闭，见 §2.8、T6。
3. ~~**首批文化主题**~~：已确认（2026-11-23）按 T8 所列 8 套。

待确认事项已全部关闭。

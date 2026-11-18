# 剧本 DSL 设计:双层结构

> 2026-09-03 与用户讨论定调:剧本中间格式拆为两个 DSL。细节未定稿。

## 决策

剧本格式 = 两个 DSL:

1. **分支图 DSL(宏观)**:故事级结构。节点(场/结局)、边与条件、全局变量(flag/数值)、变量效果、入口/结局。负责路由与全局状态。
2. **分镜剧本 DSL(微观)**:单场戏的执行时间轴。按拍(beats)执行:背景/立绘/视频镜头、台词/旁白、BGM/SFX/配音、转场、时长;内嵌交互。

## 核心设计规则(提议)

- **场景 = 带出口端口的函数**:路由级选择在分镜中声明为出口端口,由分支图连线;风味级(不影响剧情走向的)选择留在分镜内部做本地分支。
- 全局变量归分支图管;分镜可以发变量变更,但不拥有路由。
- 存档点定在场景边界(图状态 + 变量快照)。
- 每个 AI 生成元素挂 provenance(model/seed/prompt),支撑定向重生成;两级拆分 + 节点级锁定 = 需求 2 的两级微调粒度。
- 发布产物必须带 schemaVersion;runtime 承诺向后兼容旧版本(独立包无法强制更新)。
- 需要一层**设定集(世界观实体卡)**,与两个 DSL 并列,详见下方「设定集」一节。

## 设定集(第三种结构化文档,2026-09-03 补充)

与两个 DSL 并列的实体卡库,统一解决 AI 生成的一致性。卡片类型:角色 / 场景(地点)/ 核心物品,可扩展(阵营、世界观规则等)。

共同结构(每张卡四要素):

- **视觉锚点**:参考图(多视角/变体)、外观 prompt 片段
- **听觉锚点**:音色(角色)、环境声(场景)
- **文本设定**:人设/性格/说话风格;场景氛围/时代;物品的剧情意义
- **资产绑定**:指向资产系统的资产 ID(卡是设定,资产是实例)

机制:

- **prompt 组装是唯一一致性来源**:生成镜头时,prompt = 场景内角色卡 + 场景卡 + 镜头描述,系统自动拼装
- **lorebook 式注入**:LLM 生成/改写剧情时,相关卡片按引用注入上下文(类似 NovelAI/SillyTavern 的 World Book 机制)
- **发布即快照**:发布时将引用的卡片内联/锁定版本进产物——独立包自包含,卡片后续演进不影响已发布作品
- **设定卡包 = 可共享/可交易的单元**(如「民国上海」主题包:场景+服装+道具+角色),联通需求 4(通用资产)与分账体系
- 物品卡可带「剧情标记」(契诃夫之枪:已埋设/已触发),供后续做剧情连续性校验

## AI 生产管线映射

两阶段生成:LLM 先产/改分支图 → 逐场生成分镜 → 逐镜头生成 A/V(视频/TTS)。修改微调可定向打到任一层,互不冲掉。

## 待定问题

- 选择点归属:端口上提到图(推荐)vs 场内自治
- 变量作用域:仅全局 vs 允许场内局部变量
- 格式:JSON/YAML 机器格式先行,是否再做人友好的文本语法
- schema 版本号与迁移策略细则

## 2026-09-05 定稿(schema v1 已落 packages/dsl)

用户逐项拍板(对"分镜图/分镜场景/定妆照/定场照/物品图/项目配置"六项评审的结论):

- **定场照上移为场景卡**:环境是设定集一等实体(地点/时段/氛围),分镜引用之;"定场照"= 场景卡视觉锚点槽位(白天/夜晚 = variant)。不挂分镜,避免重复描述/生成/画风漂移。
- **人物定妆照 = 角色卡视觉锚点槽位**:槽位 + 用途标签(front/side/expression_*…),DSL 不定死数量;MVP 最少集正面+侧面。
- **物品卡 MVP 不做**:实体卡 type 开放枚举(character/scene/item/custom),解析端对未知类型宽容;将来加物品卡是纯增量。
- **边守卫 = 结构化条件树**({all|any|not} 递归 + {var, op, value}),不做自由表达式;变量效果 = {key, op: set|add, value}。
- **全局风格锚点**入项目配置(style.prompt + 可选风格参考图)——跨镜头画风一致 = 风格锚点 + 各卡视觉锚点。
- **稳定 ID**:实体/节点/分镜在项目内用 slug(`^[a-z][a-z0-9_-]{1,63}$`),变量用 camelCase;不靠数组下标。
- **DSL 与平台数据边界**:DSL 只装内容与结构;生成产物/生成状态/资产 ID 属平台资产系统,DSL 经 AssetRef 引用(内容模型自有、生成后端可插拔的落地)。
- **变量 MVP 仅全局**;选择点归属确认为"路由级上提分支图,风味选择留分镜内"。
- **格式 JSON-first**:zod 单源(@actiwave/dsl),SCHEMA_VERSION=1;人友好文本语法后置。
- 原待定问题全部关闭。
- 持久化(推荐待拍板):单 Postgres,关系表 + JSONB 文档体(project_docs 按 kind 整读整写、project_versions 发布快照、assets/generation_jobs/saves 关系管理),不引入 MongoDB。

## 2026-09-05 补充定稿(存储与内容节点锚点)

- **每个内容节点的双轴锚点**(确定 prompt 字段,JSONB 只收尾):
  - Project:premise(叙事根:世界设定/时代/基调/禁忌,自由长文本)+ style.prompt(视觉根)
  - EntityCard:profile(叙事锚点:人设/性格/口吻——注入叙事轴)+ visual.prompt/slots(视觉锚点)
  - Shot:intent(导演意图:本镜要达成什么,LLM 改写上下文/AI 展开种子/大纲摘要)+ beats[].prompt(镜头执行)
  - 注入契约:profile/premise/intent 自动注入;text 开放记录**默认不注入**(防"填了设定 AI 不知道"的隐性失效)
- **存储**:单 Postgres,关系表 + JSONB(ADR-015);玩法变量集是 c_projects.variables jsonb(整读整写,不拆行表);分支图/单条分镜均为百 KB 量级 JSONB,Postgres 舒适区;文本字段上限在校验层设
- **守卫引用**:条件树按 key 字符串引用变量,validateProject 三层校验(引用存在/类型匹配/声明自洽)保存时闭环;变量改名走编辑器一键同步重命名,不做 uuid 间接层(守卫保持人可读)
- **表清单**(c_ 前缀=内容域):c_projects(owner/元数据/风格/生成参数/variables/premise)、c_codex_entities(type 开放枚举+slug+doc)、c_storyboard_maps(1:1 doc)、c_shots(slug+doc)、c_assets(元数据+生成状态+provenance)、c_project_history(快照 append-only+保留策略)、c_project_versions(发布快照 append-only 永久)
- **抽取列防漂移**:slug/name/title 为 doc 抽取列,CHECK(doc->>'slug'=slug) 锁一致;doc 是事实源

## 2026-09-05 落地记录(commit 9d6e687)

- schema v1 + validate 已进 packages/dsl(types.ts/validate.ts,10 测试);SCHEMA_VERSION=1
- 七表迁移 0005 + creator 域规则 0006 已上线;/api/creator/projects CRUD + /create/projects 页面可用
- **坑**:drizzle journal 手工补登时 0005 双登记 → 全新库 CREATE TYPE 撞车(42710);journal 是迁移器唯一事实源,改 SQL 文件后必须核对 journal 唯一性
- M0 剩余:codex/graph/shots 子资源 CRUD(契约已留 CodexEntitySummary 位)→ runtime-core 状态机 → 样例剧本验收(分支/变量改结局/存档)

## 2026-09-07 定稿:Beat 拍平为分镜表行(v1 内重定义,不做向前兼容)

分镜详情页定为画布 + 分镜表;beat 从判别联合(bg/sprite/shot/line/narration/bgm/sfx/choice/wait)拍平为**同构行**,每行即分镜表一行:镜号(视图序号,不存)/时长/情节描述/镜位/运镜/光影氛围/对白旁白/音效。

- **Beat 同构行**:`durationMs`(必填默认 2000)/ `description`(自由文本)/ `shotSize`(12 值中文枚举,必填默认"中景":全景/大远景/远景/中远景/中景/中近景/近景/特写/大特写/全身景/半身景/头肩景)/ `cameraMove`(9 值中文枚举,默认"固定":固定/推/拉/摇/移/跟/升降/环绕/手持)/ `lighting`(自由文本)/ `dialogue`({speaker,text}[],speaker="旁白"或实体名)/ `sfx`(自由文本)
- **资产引用 = @ 语法**:description 与 dialogue 的 speaker/text 中 `@名` 引用实体(name 或 slug 精确匹配);分镜页「自动布局」提取全部 @ 引用并集展示为上方资产卡(复用设定集画布卡样式);未匹配 @ 标红;validateProject 校验「@xx 不在设定集」
- **移除类型**:choice(风味选择后置)/ wait(时长即停顿)/ bg、sprite(画面由描述+镜位+运镜+光影驱动,生成时自动拼实体卡)/ **Shot.scene、Shot.characters**(引用全部走 @)
- **bgm 升分镜级**:Shot.bgm {asset?, prompt?}
- **迁移(懒)**:读到旧结构(beats 带 kind)即转换回写。规则:shot beat→行;后随 line/narration→并入前行 dialogue(speaker=实体名/旁白);sfx→并入前行 sfx;bgm beat→Shot.bgm;bg/sprite/choice(选项效果互斥,并入进场=全部生效,语义错)/wait 丢弃;Shot.scene/characters→首行 description 前缀 @名
- 消费端/runtime 未上线,直接改 v1 定义;分阶段落地:文档 → 模型 → 分镜页功能

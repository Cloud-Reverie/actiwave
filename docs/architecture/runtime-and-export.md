# 运行时与导出

> 相关决策：ADR-023、ADR-028、ADR-034、ADR-039。内容格式见 [product/content-model.md](../product/content-model.md)。

## 引擎（packages/runtime-core）

纯函数状态机：`transition(state, event, bundle) → { state, commands }`，不碰 DOM、时钟和随机数，同一输入恒得同一输出。

- 事件：`START`、`SELECT_STORYLINE`、`ADVANCE`、`SELECT_OPTION`、`CONTINUE`、`SELECT_CHAPTER`（选路页，ADR-097）、`LOAD`。
- 指令：`SELECT_STORYLINE`（选角画面）、`RENDER_BEAT`（一拍画面）、`SHOW_CHOICES`（选择卡）、`END`（结局）、`SHOW_RECAP`（章节结算，ADR-064）、`SHOW_ROUTE`（选路页，ADR-097）。
- 执行顺序：进镜先应用分镜 `effects` → 逐拍推进 → 拍上锚定的选择卡弹出等待 → 选项按序执行 `effects` 后 `goto` 或顺序继续 → 镜内拍尽按分支图边路由 → 结局镜播完结束。死胡同按结局处理，避免卡死。
- 选项出现条件（ADR-057）：弹出选择卡时逐个求值选项的 `condition`。`SHOW_CHOICES` 的每个选项带 `locked` 和 `hint`：不满足且 `lockedDisplay` 为缺省的 `disable` 时置灰并显示 `lockedHint`（未填为「条件未满足」）；为 `hide` 时不下发。选择锁定的选项会被忽略，状态不变，也不计入游玩进度。读档重发选择卡时按当时的变量重新求值。剧情回廊里只能经由带条件的选项到达的幕，与只能经由守卫边到达的幕一样显示为未解锁。已导出的 App 需要重新导出才支持条件。
- 问询选项（ADR-063 C5）：`EngineState.asked` 记每张卡问过的选项（键 `{分镜}/{卡}`），`SHOW_CHOICES` 不下发问过的，再选也被忽略；离开这张卡（选了不是问询的选项）时清掉它的记录。带 `goto` 的问询压一层 `returns`（返回点：分镜、锚定拍序号、卡），跳去的那一镜拍尽时不走连线，回到栈顶的卡；走到结局镜照常结束；途中又停在栈里的卡上（如跳回本镜）时栈截到它下面；问询分支里选了带 `goto` 的普通选项算真正的分支，清空返回栈。回到卡上时画面停在问询分支最后一拍，不重播锚定拍。两个字段都是可选的，旧存档照常读（引擎版本不变）；存档和回放点里的这两个字段经 `cleanInquiry` 清洗，指向已删的卡的返回点丢掉。进度里回到卡上不算进入新的一幕，问询分支的回放点带着返回点。
- 章节结算（ADR-064 D7、D8，判断改按 ADR-097）：`EngineState.visitedChapters` 按先后记本局去过的章、`settledChapters` 记结算过的章（章节 id），旧存档没有、或记的章已删掉时按所在分镜（结局后按结局分镜）推出。沿连线、选项跳转或选路页去下一镜时，目标分镜所在章本局没去过、且刚离开的那一章写了结算又还没结算过，就停在 `phase: "recap"`（`recap: { chapter, next }`）并发 `SHOW_RECAP`（`after: "next"`，带 `nextChapter`）；玩家发 `CONTINUE` 后才进目标分镜。跳章只结算刚离开的那一章；倒叙回到去过的章不结算，再出来时结算最近去的、还没结算的那一章。问询分支不算换章。走到结局后（`phase: "ended"`）玩家发 `CONTINUE`：结局所在章写了结算、结局没关掉（`ending.recap: false`）时停在 `recap`（`recap: { chapter }`，没有 `next`）并发 `SHOW_RECAP`（`after: "ending"`）；`endingRecapIndex` 给结局页判断要不要显示「继续」。评语由 `pickRecapQuotes` 按当时的变量挑：只在满足条件的里挑，带条件的优先，同一个人一句，最多 3 句，按作者写的顺序排；本线主角（`playerCharacter`）自己的评语不出，章节按作品共用，这些评语留给其他线（「他人眼中的你」）。读档停在结算页时重发同一条结算；章节或结算已删掉时，跨章的直接进目标分镜，结局之后的回到结局页。从回廊重玩是新的一局，回放点不带去过的章。没有章节的作品不结算、不记去过的章，`CONTINUE` 一律忽略。字段都是可选的，引擎版本不变。
- `peekNextBeat`：只读预取下一拍，供壳层预加载视频；问询分支播完前不越过去。
- 呈现推导（`presentBeat`）：背景取本拍情节描述里第一个 `@` 场景的主图，覆盖上一拍；本拍没有 `@` 场景时沿用。立绘取情节描述里 `@` 到的人物和对白的说话人（全身正面优先）；对白正文里提到的人物不上立绘。
- 旁白（`narration`）：情节描述是给分镜和生成用的，不是台词。有对白或有拍级视频的拍不显示；只有纯图文且无对白的拍，显示去掉 `@` 标记（slug 换成名字）的情节描述，避免文本框空白。长期应在 DSL 里拆出独立的"玩家旁白"字段。
- 存档：`serialize` / `deserialize`；`schemaVersion` 或引擎版本不同、引用的线或分镜已不存在时拒绝读档。
- 游玩进度（`progress.ts`，ADR-053）：`recordProgress(progress, before, event, after, bundle)` 在每次状态推进后记录进入过的分镜、走过的连线（图边 `{线}|{起点节点}->{终点节点}`、选项跳转 `{线}|choice:{选项}`）、选过的选项、达成的结局，以及每幕最近一次进入时的状态（回放点）和看完过的拍（`seenBeats`，`{分镜}#{拍序号}`，从这一拍往下推进时才记）。读档不计入。`checkpointFor` 校验分镜、剧情线仍在、变量类型未变（新增变量补初值），失效返回 `null`。`mergeProgress` 合并本机与云端（并集，结局取较早时间）。
- 图鉴（`codex.ts`，ADR-063）：`codexState(bundle, progress)` 由看过的拍推出收录——实体在某一拍「在场」（情节描述 `@` 到或开口说话），或名字、别称、`@` 出现在玩家看到的文字里（旁白、对白、锚在这一拍的选择卡提问），名字与别称少于 2 个字的不参与匹配（`codexMatcher`，最长优先，西文名按词边界）。只有发布包实体带 `player` 段时启用；`visible: false` 的实体不进图鉴。`codexNewIds` 给出已收录、还没在图鉴里点开看过（进度 `codexViewed`）的条目。`beatAnnouncements(bundle, shot, beat, collected)` 给出这一拍第一次出现、要提示的条目（人物在场亮出场卡，物品在场提示已出现，词条在场或被提到提示已收录；地点与只被提到的人物、物品静默；`announce: false` 不提示）。`beatNameCard(bundle, shot, beat)` 给出这一拍的人名题卡（`Beat.card`，C6）：人物与头衔（拍上写的优先，缺省取图鉴头衔），实体缺失或不是人物时为 null；不依赖图鉴是否启用。`endingEchoes(bundle, shot)` 给出结局的回响（C7）：说话人名字与头像取自发布包设定集，说话人不在包里的跳过。发布包的 `codexLabels`（图鉴名与四个分类名，C3）由 `normalizeCodexLabels` 清洗（去空白、截到 8 字、全空为 null），播放器用 `withCodexLabels` 盖到界面文案上，图鉴页、入口、HUD 与词条提示都跟着改名。

- 章节路线（ADR-097）：发布包的剧情线可带 `route`（只有打开了的才写进包里，每站的开头已经定好）。一章走完（没有下一幕，或无条件接到另一站的开头）时由路线定下一章：能去的只有一处、又没有锁着给人看的，直接进；否则先出本章结算（`SHOW_RECAP`，`after: "route"`），再停在 `phase: "route"` 发 `SHOW_ROUTE`（各站的状态 `open` / `locked` / `visited` / `missed` / `ahead`、去了会关掉哪几处、本局去过的章），玩家发 `SELECT_CHAPTER`。开启条件每次到选路页重新求值；带守卫的连线和选项跳转去别的章照旧直接走。规则都在 `@actiwave/dsl` 的 `route.ts`，引擎、画布、发布检查共用。
- 路径表（`paths.ts`，整改计划 3.1；算法按 ADR-097 重写）：`analyzePaths(bundle, options)` 只驱动 `transition`，把每种选法（选角、每张选择卡上当时可选的选项、选路页上能去的章）都走到。位置相同、后面还会读到的变量也相同的状态只算一次，选法数在合并后的图上相乘得到。一行（`PathRow`）是画面顺序相同的全部选法：有章节路线的线按去过的章排，其余按走过的分镜排；每行带选法数、变量取值范围、去向和几个具体选法的例子。去向：`ending` 结局、`dead_end` 停在没有出路的分镜或一章都去不了、`stuck` 选择卡上的选项全被锁、`loop` 走回经过的状态、`error`。同时统计结局、连线、分镜、带条件的选项和路线上每一站的到达情况，以及「走完一章却一处都去不了」（`stalls`）。状态超过 `maxStates`（缺省 20000）时标记 `truncated`，此时覆盖统计不完整。问询卡只分两种走法：不问直接离开，或按卡上顺序全部问一遍再离开；全部问完变量没变的不重复计数。创作端在 Web Worker 里用草稿试玩数据计算（`apps/web/lib/path-report.ts`），路径表、章节路线、剧情画布、发布前检查共用同一份结果；画布标出走不到的分镜与结局、没人走过的连线，只在没有未保存修改、没有截断时标注，保存后自动重算。

画面和旁白在播放时由引擎实时推导，不写进发布快照：引擎改动部署新版 web 即对所有已发布作品生效；导出的 App 内嵌打包时的引擎，需要重新导出。

## Web 播放器（packages/runtime-react）

`ActiwavePlayer`：标题画面、选角、AVG 画面（背景、立绘、文本框、选择卡、BGM）、结局。拍级视频用 A/B 双缓冲交叉淡化，预载下一拍；默认自动播放。多个拍可以引用同一条视频（ADR-050），每进入一拍都从头播、播完照常推进：双缓冲槽按这一次进入（引擎发的每条 `RENDER_BEAT`）认，不按视频地址认，新的一次播放总在另一个槽里换一个新元素加载，载好再交叉淡化，旧画面停在末帧，相邻两拍共用一条视频也不落黑（`screens/video-stage.ts`，P-116）。新一拍的视频加载失败时这一拍照常走完：画面留在上一拍，按没有视频的拍计时；久载不出 8 秒后放行点击，不自动跳过（P-117）。画面过渡按拍的 `transition`：背景图换图时新图加载完成后淡入、再移除旧图；立绘进场淡入；视频拍转图片拍时视频停在最后一帧淡出；图片拍转视频拍时视频层透明底，首帧出来前露出背景；黑场为整屏先黑再渐亮。开局和读档后的第一拍不做过渡。控制按钮的点击不冒泡到画面层。BGM 由「拍」决定：进入没有 BGM 的分镜即停，选择卡弹出时沿用当前曲目，同一曲目跨镜不重新起播，回到标题或剧情回廊时停止；音频元素常驻，按地址换源。自动播放开关显示为文字「自动」。视频拍平时要播完才能推进；进度里看完过的拍（重玩、换线收集结局时）显示「看过这段，点击跳过」，点击即推进，自动播放不会自己跳。对白配音（ADR-058）：`RENDER_BEAT` 带 `voices`（与 `dialogue` 逐行对齐，无配音或台词已改的行为 `null`），播放器按行顺序播放；有语音在播时 BGM 压到 25% 音量，播完恢复；自动播放等这一拍的语音播完再过 600 ms 才推进；台词一次只显示一句（ADR-101，`screens/beat-lines.ts`）：有配音跟着配音换，视频里听出了台词的拍按 `RENDER_BEAT` 的 `lineCues`（每句在视频里从第几毫秒开始）换，都没有就把这一拍的时间按字数分给各句，时间不够念完时停在最后一帧等最后一句读完；一句折成几行时一行一行亮，前面的行留着（ADR-103，`screens/row-reveal.tsx`）；视频静音起播、开始播以后打开声音，浏览器不让出声时退回静音，这一拍有配音又有 `lineCues` 时视频保持静音；静音开关同时作用于语音。配音文件随发布清单进入导出包，导出 App 需重新导出才有声音。

草稿试玩调试层（整改计划 3.1）：`ActiwavePlayer` 的可选 `debug` 渲染属性拿到当前引擎状态和 `setVar(key, value)`。创作端试玩页用它显示右上角「变量」面板，可以直接改值跳测（数值按声明的上下限截断）；停在选择卡时按新值重新判定选项是否可选；改值写进草稿试玩存档，不改作品。已发布作品和导出 App 不传 `debug`。

**手机适配（ADR-047，方案 A：手机横屏）**：`layout.ts` 按窗口判断两种状态——短边小于 500 px 为紧凑模式（收字号与间距、简介和人物介绍限行、选角卡横排可滑动、文本框与选择卡限高、触控按钮 40 px）；触屏且竖屏且短边小于 600 px 时显示"请将设备横过来"，游戏画面不挂载（计时与视频随之停止，状态保留）。所有界面元素用 `layout.ts` 的 `safe` 让开摄像头、刘海与横条，画面和背景照旧铺满：取 `env(safe-area-inset-*)` 与 `--aw-inset-*` 里大的，后者由安卓壳从系统量好写入（`MainActivity.kt`、`apps/shell/src/insets.ts`，ADR-103）；宿主页需 `viewport-fit=cover`（站内两个播放页的 `layout.tsx` 已设置）。App 里锁死双指缩放（壳的 `index.html` 与 WebView 设置），网页播放页不锁。App 内作品库固定竖屏、进入影游切到横屏、退出再回竖屏：壳层命令 `set_orientation` 调原生接口（Android `Activity.setRequestedOrientation`，iOS 给 App 代理动态加 `application:supportedInterfaceOrientationsForWindow:` 并请求窗口场景旋转，见 `apps/shell/src-tauri/src/orientation.rs`）。iOS Info.plist 须同时声明竖屏与横屏，Android 清单默认 `sensorPortrait`。竖屏提示因此只会在网页上出现。iOS 27 起 iPad 的分屏缩放无法关闭，iPad 上方向锁定可能不生效。

**作品主题（ADR-053）**：样式是内联对象，由 `makePlayerStyles(derivePlayerTokens(bundle.theme))` 生成，经 context 下发；紧凑模式只叠加尺寸覆盖。标题、选角、对白框、选项、菜单、结束画面随主题；横屏提示、读档失败横幅、平台署名位置属于系统层，固定为经典深色。发布包没有主题时使用经典深色播放器。`PlayerTitlePreview` 按 1280 × 720 渲染标题画面再等比缩放，供发布页预览；`PlayerScreenPreview` 用同一画布渲染主菜单、游戏内、选择、结局、设置五页，供样式面板预览（不注册全局键盘、不抢焦点、不播入场动画）。

下一拍视频先整段取成 Blob 再交给 `<video>`，不依赖 `preload`，因此 iOS 上"不播放不预加载"不影响换拍（真机已验证流畅）。

存档通过 `SaveStorage` 端口注入，Web 默认 localStorage：

- 发布版：键 `actiwave.save.{projectId}.v{version}`，**每次重新发布都会开新档**，旧进度不可读。
- 草稿试玩：键 `actiwave.save.{projectId}.draft`。
- 网站没有云存档。

游玩进度（剧情回廊用）走 `SaveStorage` 的可选方法 `loadProgress / saveProgress`：Web 键 `actiwave.progress.{projectId}`，**不分发布版本**，重新发布后进度仍在，已删除的分镜在回廊里自然不显示；「重新开始」只清自动存档，不清进度。进度里另记上次打开回廊的时间（`galleryOpenedAt`），之后达成的结局在主菜单显示新内容角标；以及在图鉴里点开看过的条目（`codexViewed`，合并取并集），已收录没看过的条目显示新内容角标。章节结算时记下这一章挑中的评语（`recaps`，按章节 id，`{ quotes: { speaker, text }[], at }`，合并时同一章取较晚的那次），回廊章节列表回看。跨章先出结算时，走过的连线（选项跳转记选择线）在进结算页那一步记，确认进下一章时只记进镜，不再补记连线。

**标题画面的视频与配乐（ADR-102）**：发布包 `meta.titleVideoUrl`、`meta.titleMusicUrl`，都可以没有。视频在 `screens/title.tsx` 的 `CoverVideo`，静音循环，封面垫在下面，播起来才淡入；载不出、浏览器不让自动播、系统要求减少动效时就是封面。配乐走播放器常驻的背景音乐元素（`player.tsx`），标题画面和从那里打开的回廊、图鉴、设置里都接着放，进了游戏换成分镜自己的配乐；网页上等第一次点击或按键才出声，切到后台时停。

**每一拍自己的声音（ADR-104）**：`RENDER_BEAT` 带 `videoMuted` 时视频静音，也不带 `lineCues`；带 `soundUrl` 时 `screens/game.tsx` 用单独的 `<audio data-beat-sound>` 在画面出来后放一遍，按这一次进入（`playId`）认，换拍就停，跟着暂停、静音和语音音量走。它和配乐、配音各用各的元素，互不打断。

**玩家偏好（A8）**：音乐音量、人声与视频声音的音量、静音、界面语言存本机键 `actiwave.prefs`，所有作品共用、与存档和进度分开，网页与导出 App 的壳都用 localStorage，重启后保留；界面语言没设时跟随宿主传入的 `locale`。配音时背景音乐压到当前音乐音量的 25%。设置页入口在标题菜单与游戏内 HUD，Esc 打开或关闭；游戏内 HUD 的操作栏平时收成一个开关钮，点开才有自动播放、静音、回廊、图鉴、设置、结束，点画面或 5 秒没有操作就收起（ADR-100）；游戏内快捷键：空格暂停 / 继续（视频、配音与自动推进一起停，换拍自动解除），← → 在视频里快退 / 快进 5 秒、没有视频时 → 推进；选择卡、选角、结局与设置页开着时不响应（方向键留给选项）。图鉴（ADR-063）入口在标题菜单与游戏内 HUD，浮在当前画面上，游戏中打开时视频、配音与自动推进停下，Esc 关闭（不触发设置页）。换拍时按 `beatAnnouncements` 排出人物出场卡与物品、词条提示（以这一拍之前的收录为准，本次已提示过的不再提示），离开游戏画面清空；拍上有人名题卡（C6）时先排它（每次播到都亮，图鉴关着也亮，回廊「回看这一幕」时也亮），同一拍里该人物不再亮自动出场卡；回看不记看过，自动出场卡与提示不出。选角后若主角的图鉴资料有头衔或一句介绍，先显示身份题卡（`IdentityScreen`，盖住游戏画面，拍不开始播），玩家点「领取身份」才开场，之后这一局不再给主角亮出场卡；回廊重看不出身份题卡。结局分镜有回响（C7）时，结局页两种版式都多一个「聆听回响」，点开浮层（`EchoPanel`，浮层与关闭按钮沿用图鉴小卡）：每条头像（没有图时用名字首字）、名字、语音条（长度随时长）与台词，没配音的只显示文字；同一时间只播一句，播放时按对白配音的规则压低背景音乐，音量与静音跟玩家偏好；Esc 只关浮层，不打开设置页。选择卡有待机画面（C8，`choiceIdle(bundle, shot, cardId)`）时，等待期间由 `IdleLoop` 盖在停帧画面上循环播放片段（静音）：两个 video 轮流，播到区间结尾前约 0.4 秒交叉淡化到下一段，只有一段时淡回它自己的开头（ADR-063 D1）；区间按视频实际时长夹取，夹完不到 0.5 秒就用整段。到淡化点的检查逐帧做，另在 `timeupdate` 与下一段就绪时补查（后台页与部分嵌入环境 rAF 会停而视频照播）。第一段真正开播前整层透明，起播被拒时仍是停帧画面；有待机画面时不做「呼吸」推近；暂停、设置页开着时停下；选了选项后淡出再卸载。锚定拍播放时（`idleAfterBeat`）就把片段预载成 Blob，这些预载不随换拍作废。字幕、旁白与选择卡提问经 `CodexLiveContext` 高亮图鉴实体，点开图鉴小卡时游戏暂停。发布包没有图鉴段时不提供这个 context，字幕原样输出。游戏中点关闭先弹退出确认（进度每拍自动保存，确认框只提醒这一点），Esc 或点框外等于继续游戏；底板随主题的 `player.panel`。

**网页字体（A3b）**：发布包带 `fonts`（发布时生成的字体子集）时，播放器用 FontFace 注册第一款，加载完成后排到主题字体栈最前，加载失败或草稿试玩时用主题的系统字体栈。导出包里字体与其他媒体一样经 `awpkg://` 读取（`font/woff2`）。

**游玩埋点（ADR-062）**：`ActiwavePlayer` 的可选 `onTelemetry` 回调收到开始游玩（新开局、读档、从回放点重玩）、进入分镜（一幕的第一拍）、做出选择（带选择卡停留毫秒数）、到达结局、打开回廊；回看一幕不记。只有网页播放页传入（`apps/web/lib/play-telemetry.ts` 攒批上报到 `POST /api/works/{id}/events`，加上首屏加载时长）；草稿试玩与导出 App 不传，不上报。

**剧情回廊（ADR-053）**：`GalleryScreen` 是长卷的玩家视图，入口在标题菜单、结束画面、游戏内菜单，作品关闭回廊（发布包 `gallery.enabled = false`）时都不显示。横屏为长卷 + 右侧详情卡 + 底部结局收藏；手机竖屏为 TB 长卷 + 底部抽屉，竖屏提示页上有入口（游戏仍要求横屏）。走过的路按进度里的连线点亮（`buildScrollModel` 的 `walked`），没走过的轨道画虚线，条件闸只显示「需满足条件」。剧透三档（`hidden` / `names` / `open`）控制没走到的幕与结局显示到什么程度。「从这里重玩」把回放点当作存档读入，覆盖自动存档、保留进度；「回看这一幕」不存档、不记进度，离开这一幕即回到回廊并恢复暂离的游戏。整条线一卷时坐标取发布包里编辑器存的布局，缺坐标的节点按同一个 `autoLayout` 补；详情卡的「第几幕」按 `computeDepth`（选项跳转算一步，问询回跳与回环不算，ADR-065）。回廊的长卷与编辑器共用 `runtime-react/scroll` 组件，作品主题选了纹样包时同样绘出角花、结局章与背景纹理（设计体系 §10.7）。回廊底层的全景按 `galleryPanorama` 挑（ADR-063 C9）：本线的画卷背景（发布包 `storylines[].backdrop`）优先，其次纹样包全景，都没有时封面虚化；竖屏依次找本线竖版、纹样包竖版、本线横版（裁切铺满）。地址检查与 `backdropOf` 相同（只认 http(s)、`/` 与 `awpkg://`），导出按 URL 扫描打包。

**回廊一章一卷（ADR-064 E6）**：一条剧情线按章分卷的条件是作品有章节、且这条线从开始走得到的幕都归了章（`lineChaptered`；发布时必定如此，草稿里有没分章的幕时整条线仍是一卷，与以前一致）。分卷时先看章节列表（`lineChapters`）：只列这条线上有幕的章，按章序；每张卷有卷首图（作者设的，缺省本章第一幕的首帧）、章序、章名、题记、本章探索（不含结局，同结算页）与「回看本章结算」（进度里记过这一章的评语时，打开回响同款浮层，配音取作品里同一句的；写了结算但还没看过时提示「离开本章后可回看结算」）。这条线开头的那一章和走过任一幕的章能点开，其余只写「第 N 章 · 未解锁」、不给卷首图。从游戏里打开回廊时直接到当前所在的章。点开一章看分章画卷（`chapterScroll`）：取本章、本线的子图重新排布（`story-map` 的 `autoLayout`，与编辑器同一套规则，选项跳转参与，ADR-065），从开始点或别章进来的连线按目标幕汇到开始点，连到别章的连线（含倒叙、选项跳转）汇成卷尾出口，每个目标章一个，排在最右一列；出口没解锁时置灰加锁、不可点，解锁的点了直接换到那一章。走过的路按子图连线对应的原图连线点亮（`origin`）。顶栏换成章名、「回看本章结算」与「全部章节」，底部结局收藏与进度只算本章（「6 幕全部走过 · 每张选择卡的选项都试过了」）；章节列表底部是这条线的探索、进过几章、看过几章的结算与结局收藏。切换剧情线时停在同一章，那条线没有这一章（或还没进过）就回到章节列表。出口造型由纹样包的 `player.scenery.exit` 提供（唐·宫阙牌坊、蒸汽朋克舱门、未来科技光闸，牌匾写章序），没有时画通用胶囊。手机横屏的分章画卷顶栏只留章名、「回看本章结算」与「全部章节」。只有结局的章走到结局也算进过，章节卡上的探索度这时按走到的结局算（`chapterPercent`）。分章画卷的底图先用本章的画卷背景，本章没设再用本线的（`scrollBackdrop`，ADR-064 D9、E7），再交给 `galleryPanorama` 按横竖屏挑图：本章那一套没有竖版时竖屏先找纹样包竖版，再用本章横版，不混用本线的竖版；章节列表与整条线一卷时用本线的。

**选路页（ADR-097）**：引擎停在 `phase: "route"` 时显示。`look: "cards"` 是一排卡片；`look: "map"` 且有底图时是地图，底图依次取作者选的、作品主题纹样包自带的（`player.chart`，中英文各一张），都没有时退回卡片。底图按 16:9 摆，先铺满，裁切时往有地点的一边挪，地点散得太开就缩小；几何在 `route-map.ts`，选路页、回廊和创作端拖地点用同一套。地图上画走过的路线、玩家所在处（纹样包 `player.vessel`，没有时是一颗菱形）、还没连到的地方（问号）；没摆位置的站收在角落。去了会错过别处时先确认一次。

**回廊的路线图（ADR-097）**：打开了章节路线的线，按章分卷的列表按去过的先后排，上面画这一局的路线。进度里另记每一局的路线（`voyages`，最近的在前，留 8 局）：先后去过哪几章、每次停在选路页时的状态、到达的结局。「从这次选路重来」回到当时的选路页另开一局，原来那一局停在哪也留着，可以接着玩。

**从某一章试玩、走一遍（ADR-097）**：创作端用 `routeWalker`（`route-walk.ts`）跑引擎，把一章里的每种选法合并成几种不同的结果，得到去过哪几章、数值是多少的状态；试玩拿这个状态当起点，不记进度、不发埋点。

**章节结算（ADR-064 E5）**：有章节的作品，游戏内顶栏左侧显示当前分镜所在的章（「第一章　灯市」，英文「Chapter 1 · …」，`currentChapter`、`chapterHeading`）；没分章的分镜与没有章节的作品不显示，顶栏与以前一致。引擎进 `recap` 阶段时播放器切到结算页（`RecapScreen`，槽位 `player.recap`：`classic` 跟随主题的面板底板，唐·宫阙用 `scroll`，卷轴纸面、标题两侧点缀、评语左右交替）：章名与题记、本章事件、本章探索（这条剧情线从开始走得到、归这一章的幕里走过几幕，结局不算；走过的幕里还有几个选项没选过，`chapterExploration`）、新收入图鉴（已收录的条目里最早在这一章的拍里收录的，按章序算，重看不改归属，`chapterNewCodex`）、「他人眼中的你」（头像、名字、台词与语音条，`recapQuoteViews`；语音与回响共用 `useVoiceToggle`，同一时间一句，播放时压低背景音乐）。探索、新收入、评语为空时那一块不显示。跨章时按钮是主菜单、剧情回廊、下一章（发 `CONTINUE` 进目标分镜）；本章写了结算时结局页底部只剩「继续」（有回响时还有「聆听回响」；作者标了关键选择且玩家走到过时还有「去关键选择处」，`seal` 版式没标时是「从关键选择重来」，与提示放在同一页），点了进结算，按钮换成剧情回廊、重新开始、主菜单，标题上方写本局的结局（多结局带序号）与「本局到此」。停在结算页时自动存档也停在这里，主菜单「继续游戏」、读档、回廊「继续游戏」都回到结算页；回廊回看走到换章即结束回看。

## 客户端壳层（apps/shell，Tauri 2）

ADR-047。四端共用一套代码，界面就是 `ActiwavePlayer`：

- **电脑端单作品**：安装包 `Resources/content/` 内嵌 .awpkg 目录，启动即播。通用壳预构建一次，每部作品复制内容、改 Info.plist、重新签名即可，不重新编译。
- **移动端作品库**：从站点公开接口列出作品，下载到应用数据目录（先写 `content.partial`，完成后改名），离线游玩。服务端接口（ADR-049）：`/api/works/{id}/versions/{v}/manifest` 文件清单（SHA-256、大小、权益位 `entitlement`，本期恒为 `full`）、`/api/users/me/saves/{projectId}?slot=auto|progress` 云存档（以客户端修改时间为准，只接受更新的写入；`progress` 槽存剧情回廊进度，客户端读取时先与本机合并再推送）、`/api/users/me/blocks` 屏蔽、`/api/works/{id}/report` 举报（游客可用，按来源限频）。
- **移动端 App 界面**（`src/app/`，ADR-049）：发现 / 我的两个标签、作品详情、下载管理（按清单校验、断点续传、取消、删除、新版本提示）、登录注册、云存档同步、举报与屏蔽、设置（语言、隐私政策、账号删除）；界面与播放器中英双语。普通接口由前端经 `@actiwave/api` 直连站点（服务端 CORS 放行 `tauri://localhost` 与 `http://tauri.localhost`），下载走 Rust 命令。
- **本地媒体**：Rust 注册 `awpkg` 协议，按当前作品目录读文件，支持单段 Range、拒绝越界路径；前端用 `convertFileSrc(key, "awpkg")` 把 bundle 中的 `awpkg://{key}` 换成本平台地址。
- **诊断**：`AW_SELFTEST=1`（或应用数据目录下 `selftest` 文件）启动即跑媒体自检，右下角的「诊断」面板也只在这种模式（与浏览器预览）里出现，玩家看不到；`AW_AUTOWORK=<作品id>`（或 `autowork` 文件）自动下载并自检，用于无人值守验证（自检只加载 `http(s):`、`awpkg:`、`asset:` 地址，P-111）。Windows 验证见 `.github/workflows/shell-windows.yml`：`export` 模式下载构建机产出的真实 Windows 导出包，先自检，再用 `scripts/play-check.ps1` 经 UI Automation 按给定路线玩到结局与结算并截图（导出验收用，见 [operations/deploy.md](../operations/deploy.md)）。壳的 WebView2 附加参数由 wry 写死，环境变量与注册表都开不了远程调试端口（P-112）。
- **Steam**：`--features steam` 编译，需随包附带 `libsteam_api.dylib` / `steam_api64.dll`。

浏览器预览（调播放器用）：`node scripts/serve-content.mjs <内容目录> 8099` 起内容服务，再 `pnpm vite`，访问 `http://localhost:1420/?content=http://localhost:8099`；不在 Tauri 里时前端直接从该服务读内容包。

常用命令（在 `apps/shell`）：`pnpm tauri build --bundles app`（macOS 通用壳）、`pnpm tauri ios build --target aarch64-sim`、`pnpm tauri android build --debug --target aarch64 --apk`。测试内容包用 `node scripts/fetch-awpkg.mjs <站点> <作品id> <目录>/content` 生成。作品库 App 默认连线上站点;本地联调在构建前设 `VITE_SITE=http://localhost:3001`(模拟器可直接访问本机),正式包不要带这个变量。

## Bundle 组装

服务端 `ProjectsService.assemblePlayBundle`：全量校验 → 解析设定卡槽位 URL → 每拍取最新一段生成好的视频，没有视频的拍带首帧 `frameUrl`（播放器整幅显示首帧、不叠立绘，ADR-094）→ 选角卡解析 → 封面（`coverAssetId` 优先，否则首个场景定场图）→ 作品主题（`normalizeTheme` 归一）、回廊设置、编辑器排布与分镜首帧缩略图（可选字段，ADR-053）。草稿试玩实时组装；发布时组装结果写入 `c_project_versions`（同时保存可编辑源快照与文件清单，见 [protocols/publication.md](../protocols/publication.md)）。

## 导出（每部作品一个独立应用）

ADR-034 构建域 + ADR-047 通用壳 + ADR-099 安卓。

```
创作端发布页「更多设置 → 导出应用」：导出 Mac 版 / Windows 版 / 安卓版
  → server 写 c_export_jobs(target) + 入队 export.macos-app(三个平台共用此队列名)（同一事务）
  → builder 容器（本地模式，ADR-048）消费队列，带租约与心跳
  → 从共享存储读指定发布版本的 bundle 与文件，逐个核对 SHA-256 → 组 .awpkg 内容包
  → 取镜像内置的通用壳（构建镜像时从 GitHub Release shell-v<版本> 下载）→ 注入内容
      Mac：复制 .app → Resources/content → 改 Info.plist 名称与 Bundle ID → rcodesign 签名（默认 ad-hoc；配了 Developer ID 则签名 + 公证 + 装订，ADR-069）→ zip（.app.zip）
      Windows：<作品名>/<作品名>.exe（改写版本信息里的名称）+ content/ 便携目录 → zip（.windows.zip）
      安卓：换清单（包名、名字、版本号、横屏、图标）→ content/ 不压缩放进 assets/ → 工具箱裁的封面换掉占位图标 → 对齐、v2 签名（.apk，ADR-099）
  → 产物写入共享存储 → 消费端「下载 App」对应平台点亮
（远程模式：外部机器轮询 /api/builder/tasks/next 领取、POST /api/builder/tasks/result 交付，打包代码相同）
```

- 每部作品不重新编译，打包耗时约 1 秒（不含下载资产与上传）。
- 每个作品每个目标同时只有一个进行中任务（`c_export_jobs_one_active` 唯一索引在 `(project_id, target)` 上），几个平台可并行。
- 通用壳由 `.github/workflows/shell-release.yml` 手动构建发布：macOS 为 universal（Apple 芯片 + Intel），Windows 为 x64 exe，安卓为未签名的 APK（arm64 + armv7，在 GitHub 的 Linux 机器上编，发布前出一个样品包用官方工具验签名和对齐）。只有 `apps/shell` 改动时需要重新发布；版本号取 `apps/shell/src-tauri/tauri.conf.json`。macOS 默认在自托管 runner（标签 `shell-mac`）上构建，那台机器离线时运行时选 `mac_runner=github-hosted`；`publish` 关掉时只构建不发布，产物留在本次运行里。
- `.awpkg`：`content/{manifest.json, bundle.json, data/{key}}`，bundle 内 `/api/files/{key}` 全部改写为 `awpkg://{key}`，manifest 带 sha256 与大小。
- 构建机鉴权：`BUILDER_TOKEN`；远程模式环境变量 `BUILDER_REMOTE_URL`、`BUILDER_UPLOAD_URL`；通用壳相关见 [operations/deploy.md](../operations/deploy.md) 的"构建机"。

- 安卓单作品 App 从安装包里直接读内容：`src-tauri/src/apk.rs` 向 AssetManager 要文件描述符和偏移，要求 `assets/content/` 里的文件不压缩。`MainActivity` 见到 `assets/content/manifest.json` 就按游戏的样子显示（全屏、常亮），返回键由 `App.tsx` 转成播放器的 `GoBack`。

### 已知问题

- Mac 默认 ad-hoc 签名：浏览器下载后 macOS 15 起提示「已损坏，无法打开」，右键打开与「仍要打开」都无效，只能清除隔离属性（下载弹层有步骤）。builder 已支持 Developer ID 签名 + 公证（ADR-069），配好三个证书文件即启用。Windows 未签名，SmartScreen 会提示，正式分发需 Windows 代码签名。
- 电脑端所有单作品 App 共用编译时的标识 `ai.actiwave.player` 作为应用数据目录（存档按作品 id 区分，互不覆盖）。
- Windows 包的 exe 版本信息（FileDescription、ProductName、InternalName、OriginalFilename）由 builder 用 `resedit` 改成作品名（纯 JS，Linux 上即可跑），任务管理器、任务栏与文件属性里显示作品名；公司名与版本号保留通用壳的。电脑端两个平台的图标仍是通用壳的图标，安卓用作品封面。接入 Windows 代码签名后，签名必须放在改写之后。

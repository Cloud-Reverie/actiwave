# 凌波 ActiWave 设计体系「深水剧场」v1

> 视觉方向决策见 [decisions.md](./decisions.md) ADR-037。本文档是全站视觉的唯一权威清单:
> token 色值、字体、组件规范、图标策略。改视觉先改这里,再改代码。
> 静态预览稿:`../artifact/design/preview.html`(单文件自包含,浏览器直接打开)。

## 1. 设计概念

从 slogan「凌波逐浪,梦起千章 / Act on waves, where stories rise」提炼三个视觉母题:

| 母题 | 色彩载体 | 品牌语义 |
|---|---|---|
| **浪** | 浪青(主色) | ActiWave 的 Act/Wave:互动、行动、逐浪 |
| **梦** | 梦紫(辅色) | 「梦起千章」:故事、剧本、想象力 |
| **月** | 月金(点缀) | logo 月牙:高光、成就、发布/精品标记 |

三个区域的空间叙事:

- **消费端 = 水下剧场**:观众潜入深水,作品卡是发光的"故事岛屿"。
- **创作端 = 浪潮工坊**:深色编辑器,游戏引擎风(Unity/Unreal/Twine 编辑器均为深色)。
- **管理端 = 舰桥**:与创作端同壳深色,更克制(少辉光、少渐变)。

签名动效:**涟漪**(loading/按压反馈)与**浪涌**(卡片 hover:上浮 + 浪青描边辉光 + 封面底部浪线扫过)。

## 2. 色彩 token

落地形态:`globals.css` 头部 `:root` CSS 变量(现为绿地,无历史变量冲突;`--side-sheet-w`、`--vt-*` 三个局部变量保留)。

### 2.1 底色(深水三档 + 1)

| token | 色值 | 用途 |
|---|---|---|
| `--bg-abyss` | `#070d16` | 页面底(深渊) |
| `--bg-deep` | `#0d1523` | 侧栏 / 顶栏 / 嵌套区(深海) |
| `--bg-island` | `#141e30` | 卡片 / 弹窗(浮岛) |
| `--bg-island-2` | `#1a2740` | 卡片内嵌区 / hover 抬升面 |
| `--line` | `#22304a` | 常规描边 |
| `--line-strong` | `#31435f` | hover/强调描边 |

### 2.2 品牌三原色

| token | 色值 | 用途 |
|---|---|---|
| `--wave` | `#22d3ee` | 主色:主按钮、链接、active 态、辉光 |
| `--wave-bright` | `#7dd3fc` | hover 提亮 / 渐变端 / 大标题渐变起点 |
| `--wave-deep` | `#0e7490` | 按压态 / 深渐变端 |
| `--dream` | `#a78bfa` | 辅色:改编/创作相关、次级强调 |
| `--dream-deep` | `#7c66e8` | 梦紫按压/渐变端 |
| `--moon` | `#f0d98c` | 点缀:发布标记、精品徽章、成就高光 |

### 2.3 文字与语义

| token | 色值 | 用途 |
|---|---|---|
| `--ink` | `#e8ecf1` | 主文字(浪花白) |
| `--ink-dim` | `#93a4bd` | 次要文字 |
| `--ink-faint` | `#5c6f8c` | 占位/禁用/时间戳 |
| `--success` | `#34d399` | 成功/在线 |
| `--danger` | `#f87171` | 危险/离线 |
| `--warning` | `#fbbf24` | 警告 |

### 2.4 渐变与辉光

```css
--grad-brand: linear-gradient(100deg, var(--wave-bright), var(--wave) 45%, var(--dream));
/* 用途:hero 标题文字渐变、主 CTA 背景——「从浪到梦」,一句 slogan 的视觉化 */
--glow-wave: 0 0 0 1px rgba(34,211,238,.35), 0 8px 32px rgba(34,211,238,.12);
--shadow-card: 0 8px 24px rgba(2,8,18,.45);
--shadow-pop: 0 18px 60px rgba(0,0,0,.55);
```

## 3. 字体

| 角色 | 字体栈 | 说明 |
|---|---|---|
| 展示(英文/数字/标题) | `"Space Grotesk"`(next/font,google) + 系统中文字栈 | 游戏感的几何无衬线;只拉拉丁子集,体积小 |
| 正文 | `system-ui, -apple-system, "PingFang SC", "Microsoft YaHei", sans-serif` | 沿用现有栈,不引入重型 CJK webfont |
| 等宽 | `ui-monospace, SFMono-Regular, Menlo, monospace` | 数据/代码(监控页、日志) |

字重/字距惯例:页面大标题 600-700 + `letter-spacing:.04em`;slogan 级展示句 `letter-spacing:.12em`(播放器标题画面现有手法,上升为全站惯例);正文 14px/1.6;辅助 12-13px。

## 4. 圆角 / 动效 token

```css
--r-sm: 8px;  --r-md: 12px;  --r-lg: 16px;  --r-pill: 999px;
--ease-wave: cubic-bezier(.22,.9,.28,1);
--dur-fast: 160ms;  --dur-med: 240ms;  --dur-slow: 400ms;
```

- hover 上浮统一 `translateY(-3px)` + `--glow-wave`(消费端卡片现有 3px 惯例保留)。
- loading:涟漪 `@keyframes ripple`(双圆环扩散,浪青)。替换现有 indigo 弧 spinner 的配色。
- 保留 View Transitions 画布穿越与连线流光珠,仅把发光色从现行值对齐到 `--wave`。

## 5. 组件规范

### 5.1 按钮(收口裸元素全局样式)

现状坑点:`globals.css` 对裸 `button` 有全局样式(曾是 indigo 主按钮 + `margin-top:6px`),各组件靠覆盖注释续命。**过渡方案(已落地)**:裸 `button` 规则重定义为深水主按钮(渐变底 + 深色字,`margin-top` 已删),旧页面零改动保持可用;新代码一律用 `.btn` 类,旧调用点随分区改造逐步迁走,迁净后删除裸规则:

| 类 | 外观 | 用途 |
|---|---|---|
| `.btn` | 基类:inline-flex、高 36、padding 0 16、圆角 `--r-sm`、`font:inherit`、无 margin | 所有按钮必带 |
| `.btn-primary` | `--grad-brand` 底、深底文字 `#062030`、600 字重 | 在线体验 / 登录 / 主提交 |
| `.btn-ghost` | 透明底 + `--line` 描边,hover 描边变 `--wave` + 文字变 `--wave-bright` | 下载 App / 次级操作 |
| `.btn-violet` | 梦紫渐变底 | 我要改编 / 创作向操作 |
| `.btn-danger` | 透明底 + danger 描边与文字,hover 浅 danger 底 | 删除等 |
| `.btn:disabled` / `.disabled` | `--ink-faint` 文字 + `--bg-island-2` 底,无辉光 | 常驻置灰(如未开放改编) |

链接式按钮(`<Link>` 渲染为 a)同样挂 `.btn` 体系,消灭「试玩按钮形状和别人不一样」类问题。

### 5.2 卡片

- 基类 `.card`:`--bg-island` 底 + 1px `--line` + `--r-lg` + `--shadow-card`。
- 消费端作品卡:封面区 hover 时底部浪线(2px 渐变 `--grad-brand`)从左扫入 + 卡片上浮辉光。
- 创作端项目卡:同底但更平(无辉光,仅 hover 抬 `--line-strong` 描边),工具感。

### 5.3 状态 pill

沿用 999px 胶囊,统一为「点 + 文字」结构,色从语义 token 取:在线 `--success`、离线 `--danger`、发布 `--moon`、草稿 `--ink-faint`、改编 `--dream`。

### 5.4 表单

输入框:`--bg-abyss` 底 + `--line` 描边 + `--r-sm`;focus 时 `outline: 2px solid rgba(34,211,238,.45)`(替代现 indigo 光环);label 13px `--ink-dim`。

### 5.5 导航与页脚

- 顶栏 `.site-nav`:`--bg-deep` + 底部 1px `--line`;品牌位升级为「logo(深色砖变体) + 凌波 ActiWave 字标」,替代现纯文字「凌波」。修复 `.site-nav-link` 浅色字配白底的暗色化残留。
- **新增全站页脚**(沉浸式路由除外):左 `© 2026 ActiWave · 凌波`,中 slogan「凌波逐浪,梦起千章」,右 actiwave.ai。--bg-deep 底。
- 侧栏(admin/create 同壳):`--bg-deep` 底,active 项改为左 2px `--wave` 竖条 + `--bg-island-2` 底 + `--wave-bright` 文字(替代现 `#eef2ff` 浅底)。

## 6. 创作端画布:四阶意象「微澜 → 波涛 → 潮头 → 千章」

创作过程与品牌叙事同构:作者心中微澜起笔,终成千章。三层画布各占一境,发布时刻收束闭环——创作者亲手把一个故事从涟漪推上潮头。

| 境 | 阶段 | 页面 | 意象 | 视觉表达 |
|---|---|---|---|---|
| 一 | **微澜** | 设定集 codex | 「风起于青萍之末,浪成于微澜之间」 | **纯浪青单色系**:背景涟漪圆环(极淡、缓慢扩散);实体卡浪青描边,克制无光;一切刚开始的安静 |
| 二 | **波涛** | 分支图 graph | 波涛汹涌 | **浪青→梦紫渐变登场**:连线=洋流(渐变 + 流光珠加强),分支如浪分流;背景暗流斜纹;梦紫从此渗入=故事开始生长 |
| 三 | **潮头** | 分镜 shot | 傲立潮头 | **浪青最亮 + 月金点睛**:画布顶部潮头浪剪影(白沫曲线);结局拍/选择拍等关键节点用月金标记 |
| 四 | **千章** | 发布时刻 | 梦起千章 | **全渐变 `--grad-brand` + 月金庆祝辉光**:发布按钮与发布成功态;发布后作品卡进入消费端"水面",浪入大海 |

执行细则:

- **画布栈悬浮球(CanvasStackNav)兼作「境」指示器**:下钻时依次点亮 微澜→波涛→潮头 三段(标签 + 色阶递进),返回时反向退潮。
- **背景纹理必须极低对比**(透明度 <4%),永远服务于节点内容,不抢戏;`prefers-reduced-motion` 时涟漪/流光全部静止。
- **空态文案呼应意象**:设定集空态「浪成于微澜之间——放下第一张实体卡」;分支图空态「让故事起浪——连接第一个分镜」。
- 管理端不使用四阶意象(舰桥叙事,克制优先)。

## 7. 图标策略

- 新建 `components/icons.tsx`:统一内联 stroke SVG 图标集(沿用侧栏现有 16px stroke 风格),导出 `<IconPlay/> <IconDownload/> <IconRemix/> <IconEdit/> ...`。
- 编辑器画布/按钮中现存的 20+ 处 emoji(🧭📖🎬🖼🔊➕✅❌🗑✨🕘📁)在落地阶段渐进替换;避免 U+25B6 ▶ 这类触发 emoji 字体回退、撑大行盒的字符(创作端卡片已踩坑,改用 ▸ 并固定行高——新体系下由 SVG 图标根治)。

## 8. Logo 变体

保留「卷浪含播放三角 + 月牙」造型(已沉淀资产,`artifact/logo/`),按深色主题出**深色砖变体**:

- 方底:亮青渐变 → 深渊渐变 `#0d1523 → #101d33`(融入暗色界面);
- 浪身:`#2E8FA8→#1F8FD6` → 提亮为 `#22d3ee → #2ea8ff`(与 `--wave` 同源);
- 月牙 `#F5E9A8` → `--moon` `#f0d98c`;白沫/播放三角保持白色。
- 浅色砖原版继续用于 favicon/app icon(系统桌面多为浅色);深色砖用于站内顶栏/侧栏/页脚。

`components/brand-logo.tsx` 与 `public/icon.svg` 当前是两版手写矢量(组件版少泡泡与一层海面),落地时以深色砖为准重新单源化,加 `aria-label`。

## 9. 分区应用要点

| 区 | 页面 | 要点 |
|---|---|---|
| 消费端 | 首页 / 创作者主页 | 深渊底 + hero(渐变 slogan 大字 + 浪形 SVG 分隔线)+ 作品卡浪涌 hover;窄栏 720px 可放宽到 1080px 三列 |
| 消费端 | 登录/注册/账号 | auth-card 深色化(浮岛底),主按钮 `.btn-primary` |
| 消费端 | 播放页 | runtime-react 的 `INK/ACCENT` 常量调色对齐(`#7dd3fc` 已接近 `--wave-bright`,微调即可),不动 inline-style 架构 |
| 创作端 | 壳+列表 | 侧栏/顶栏深色,白卡 → 浮岛卡,按钮全量换 `.btn` 体系 |
| 创作端 | 画布三层 | ReactFlow 节点卡深色化(`.canvas-node` 等对齐 token);**四阶意象按第 6 节逐境落地**(背景纹理/连线色阶/悬浮球境指示) |
| 管理端 | 9 页 | 同壳深色;表格行 hover `--bg-island-2`;监控页 meter 色值对齐语义 token |

## 10. 文案统一(随视觉落地顺手修)

- metadata「AI原生」与首页「AI 原生」写法不统一 → 统一为「AI原生」。
- 首页副标保持「凌波逐浪,梦起千章 —— AI原生互动影游创作平台」。
- 播放器水印 `· 作品名 ·` 不变;页脚新增品牌 slogan 露出(见 5.5)。

# 技术坑清单

> 随代码版本化的坑单。**ID 即身份**:分配后不变、不复用,新条目取下一个号(当前最大 P-151),写进对应分类并在索引加一行。代码注释与文档一律按 ID 引用(如 `P-06`)。
>
> 守卫写在诱惑现场(代码注释);决策叙事进 [ADR](../adr/README.md);本机环境与运维凭据不入库,放工作区 memory/。

## 索引

| ID | 分类 | 条目 | 状态 |
| --- | --- | --- | --- |
| P-01 | 依赖、构建与类型检查 | pnpm 10 默认拦截依赖的构建脚本 | 现行 |
| P-02 | 依赖、构建与类型检查 | exports-only 包与 TS Node10 解析不兼容 | 现行 |
| P-03 | 依赖、构建与类型检查 | verbatimModuleSyntax 强制 type-only import | 现行 |
| P-11 | 依赖、构建与类型检查 | TS 对「export const = 复杂表达式」的声明发射会急切求值 | 现行 |
| P-21 | 依赖、构建与类型检查 | 大规模改名(包名/路径)后必须强制干净重建 | 现行 |
| P-29 | 依赖、构建与类型检查 | EdgeProps 类型上没有 curvature;每批提交前必须 tsc --noEmit | 现行 |
| P-33 | 依赖、构建与类型检查 | tsup 增量构建对新增 entry 会漏产物(旧 dist 残留) | 现行 |
| P-43 | 依赖、构建与类型检查 | e2e(vitest/swc)全绿 ≠ tsc 构建通过:server 改动后跑 `pnpm --filter @actiwave/server... run build` | 现行 |
| P-44 | 依赖、构建与类型检查 | 常驻 `tsup --watch` 会把 git stash/checkout 窗口里的旧 src 编进 dist(「dist 与 src 不一致」幽灵);server 的 `tsc --watch` 会对被换掉的文件永久失聪 | 现行 |
| P-45 | 依赖、构建与类型检查 | agent 包改动后跑 `pnpm --filter @actiwave/agent typecheck`(e2e 不覆盖它) | 现行 |
| P-130 | 依赖、构建与类型检查 | Next 15.5 自带的 React 有水合「重放」bug:外框元素等服务端数据流时被重放,同一段 HTML 被认领两次,整页打开偶发 React #418、改为浏览器重画 | 已修复:升级到 Next 16(ADR-075,2026-12-14) |
| P-137 | 依赖、构建与类型检查 | tsup 打包带 `sideEffects` 白名单的依赖(Pi)时,esbuild 删掉模块初始化调用,运行时报「不是构造函数」 | 现行 |
| P-04 | NestJS 与服务端 | tsx(及一切 esbuild 系)不发装饰器元数据 | 现行 |
| P-05 | NestJS 与服务端 | DI 注入的类必须值导入 | 现行 |
| P-36 | NestJS 与服务端 | drizzle 把驱动错误包进 cause:唯一约束冲突的 code 在 err.cause.code | 现行 |
| P-38 | NestJS 与服务端 | NestJS 模块循环依赖:初始化即崩且错误几乎无信息 | 现行 |
| P-47 | NestJS 与服务端 | generateStructured 对空响应未防护:模型偶发空 content → JSON.parse("") → 500,UI 静默失败 | 现行 |
| P-59 | NestJS 与服务端 | skill 路由复制带 max_tokens 压过代码默认 | 已失效:启动时不再复制路由,参数只有技能设置和代码默认两级(ADR-083) |
| P-60 | NestJS 与服务端 | 推理模型(M3)结构化生成三连坑 | 现行 |
| P-61 | NestJS 与服务端 | 全局异常过滤器两坑:content-type 未重置 + Fastify 原生错误 | 现行 |
| P-62 | NestJS 与服务端 | 日志/队列依赖的两处版本形态 | 现行 |
| P-06 | Node 运行时与模块解析 | Node 22 运行时读 package.json 的 `exports` | 现行 |
| P-20 | Node 运行时与模块解析 | postgres 包无 require 条件,default 导入随 Node 版本崩溃 | 现行 |
| P-136 | Node 运行时与模块解析 | Node 内置 fetch 建连只等 10 秒、没法单独调:渠道产物放在国内对象存储时,海外服务器每次下载都超时,直到签名链接过期 | 已修复:产物下载用自己的 undici 连接池(2026-12-18) |
| P-10 | 数据库、迁移与契约 | zod v4 的 `.options` 是数组不是元组 | 现行 |
| P-18 | 数据库、迁移与契约 | 端点对象的 path 是模板,客户端不能直接当 URL 用 | 现行 |
| P-28 | 数据库、迁移与契约 | zod 默认 strip 未知键 = schema 演进的静默数据丢失(懒迁移永不触发) | 现行 |
| P-30 | 数据库、迁移与契约 | 手动改迁移后快照不同步,drizzle-kit generate 会"幽灵重放" | 现行 |
| P-34 | 数据库、迁移与契约 | 存量 slug 风格 AssetRef.assetId 会炸 uuid in 查询 | 现行 |
| P-42 | 数据库、迁移与契约 | drizzle journal 的 when 必须严格递增:手写 when 会让后续迁移在增量库上静默跳过 | 现行 |
| P-46 | 数据库、迁移与契约 | postgres.js 模板里 `${str}::jsonb` 会 double-encode(存成 jsonb string 而非 object) | 现行 |
| P-56 | 数据库、迁移与契约 | 跨项目复制带 schema 校验的 doc:引用 remap 失败不能删字段,须置占位符 | 现行 |
| P-58 | 数据库、迁移与契约 | MENTION_RE 截断集缺全角标点 | 现行 |
| P-66 | 数据库、迁移与契约 | 子路径类型出口、迁移 snapshot 与 pg-boss 停机单位 | 现行 |
| P-67 | 数据库、迁移与契约 | 原始 Drizzle SQL 参数没有列编码器 | 现行 |
| P-115 | 数据库、迁移与契约 | 契约在运行时从表定义派生、从 `@actiwave/db` 包根取枚举:浏览器与导出 App 的产物带着全部服务端表结构,只改服务端的表也让壳的指纹变化 | 已修复:取自表的列改在构建期派生(ADR-066),枚举走零依赖出口,`check:shell` 扫产物(2026-11-29) |
| P-131 | 数据库、迁移与契约 | `drizzle(client)` 会改掉传进去的 postgres.js 连接的 json/jsonb 解析和序列化:之后同一个连接读 jsonb 拿到字符串、`sql.json()` 写入报错 | 现行 |
| P-32 | 任务队列(pg-boss) | pg-boss v10:未 createQueue 的队列 send 静默返回 null | 现行 |
| P-53 | 任务队列(pg-boss) | pg-boss fetch 抢占式消费必须显式 complete,否则过期重投重跑任务 | 现行 |
| P-64 | 任务队列(pg-boss) | pg-boss v10 共用 Drizzle 事务的参数编码 | 现行 |
| P-114 | 任务队列(pg-boss) | 恢复扫描分不清任务丢了还是在排队,给排队中的生成反复补投,排得越久重复越多 | 已修复:按执行记录上的 job id 查队列再决定补投(2026-11-29) |
| P-07 | 本地开发与工程纪律 | 后台起的 dev 服务留孤儿进程占端口 | 现行 |
| P-08 | 本地开发与工程纪律 | Next dev 长跑后整站不水合 | 现行 |
| P-09 | 本地开发与工程纪律 | 管道掩蔽退出码 | 现行 |
| P-23 | 本地开发与工程纪律 | dev 孤儿进程多写者竞争,坏 emit 的真凶 | 现行 |
| P-24 | 本地开发与工程纪律 | dev 栈运行中执行 next build,覆盖 .next 导致页面样式全丢 | 已失效:开发服务改用 `.next-dev`(见 P-31) |
| P-31 | 本地开发与工程纪律 | dev server 运行中跑 next build 会互踩 .next(白屏/CSS 404/刷新即 500) | 已失效:开发服务改用 `.next-dev`(2026-11-27) |
| P-41 | 本地开发与工程纪律 | turbo run dev 的并发上限:workspace 任务数超配直接全挂 | 现行 |
| P-65 | 本地开发与工程纪律 | 集成测试不得重建固定库 | 现行 |
| P-85 | 本地开发与工程纪律 | Playwright `getByRole("alert")` 会先命中 Next.js 的路由播报节点 | 现行 |
| P-106 | 本地开发与工程纪律 | 推送前没跑 CI 里的 `pnpm check:colors`,裸色值到 CI 才被拦下,后面的测试全被跳过 | 现行 |
| P-139 | 本地开发与工程纪律 | 本地 `next dev` 的 `/api` 转发把 SSE 压缩后攒着,事件整轮结束才一起到 | 现行 |
| P-12 | Docker、部署与生产运维 | `.dockerignore` 必须排除 `**/.env` | 现行 |
| P-13 | Docker、部署与生产运维 | server 生产镜像新增 workspace 依赖时,运行层要补 COPY | 现行 |
| P-14 | Docker、部署与生产运维 | pnpm workspace 下 next standalone 的 server.js 在 `.next/standalone/apps/web/server.js` | 现行 |
| P-15 | Docker、部署与生产运维 | pnpm 10 `deploy` 命令要求 inject-workspace-packages | 现行(结论:不采用 pnpm deploy) |
| P-16 | Docker、部署与生产运维 | nginx 配置必须自管 443 ssl 块 | 现行(证书现由 acme.sh 签发,路径为 /etc/nginx/ssl/actiwave.ai/) |
| P-17 | Docker、部署与生产运维 | 服务器拉不到 Docker Hub | 历史:只适用于已弃用的阿里云 ECS |
| P-22 | Docker、部署与生产运维 | Rocky/RHEL 部署 nginx 反代的三件套 | 现行 |
| P-35 | Docker、部署与生产运维 | 服务器 .env 漂移让新增必需键部署失败;管道 tail 吞退出码误判成功 | 现行 |
| P-48 | Docker、部署与生产运维 | 生产磁盘被 docker 镜像堆积打满 → postgres PANIC 重启循环(全站 502) | 现行 |
| P-68 | Docker、部署与生产运维 | 备份协调器的写挂载与快照生命周期 | 现行 |
| P-19 | Web UI 与 React Flow | `.admin-content` 是表单卡片容器,不能当通用页面容器 | 现行 |
| P-25 | Web UI 与 React Flow | 自定义边组件里 markerEnd 是 string,改箭头颜色必须在 edges 层注入 | 现行 |
| P-26 | Web UI 与 React Flow | React Flow viewport transform 是 translate+scale,不是 matrix | 现行 |
| P-27 | Web UI 与 React Flow | View Transitions:组框跳新尺寸时快照被拉伸(悬浮球"先变大再变小") | 现行 |
| P-37 | Web UI 与 React Flow | 内嵌 webview 不支持 window.prompt/confirm:确认类交互一律用应用内 Modal | 现行 |
| P-39 | Web UI 与 React Flow | React Query 未就绪时派生数组必须 useMemo,否则下游 setState effect 无限循环 | 现行 |
| P-40 | Web UI 与 React Flow | 实体变量落地后,画布节点/边 key 必须用 `${entity}.${key}` 复合锚 | 现行 |
| P-54 | Web UI 与 React Flow | 带 hover transform 的卡片内不能直接渲染 fixed 弹层,须 portal 到 body | 现行 |
| P-55 | Web UI 与 React Flow | 给兄弟覆盖层新增 z-index 时必须审计既有无 z-index 的定位层 | 现行 |
| P-57 | Web UI 与 React Flow | 批量 sed 色值替换:token 定义行被自命中成自引用循环 | 现行 |
| P-63 | Web UI 与 React Flow | 自定义弹层内联渲染在 `<label>` 内:点击冒泡触发 label 转发,造成「选完又弹开」 | 现行 |
| P-49 | 播放器与导出 | 嵌入式浏览器对 JS `video.play()` 无手势媒体强制暂停;须 autoPlay 属性挂载 + muted attribute | 现行 |
| P-50 | 播放器与导出 | 双缓冲槽内存原始 url,不可被 Blob 升级改写——否则 kick 比对永不匹配(换拍卡死) | 现行 |
| P-51 | 播放器与导出 | Flutter 播放器 PoC 坑单(ADR-035 前置验证,2026-09-10) | 已失效:Flutter 播放器已删除(ADR-047) |
| P-52 | 播放器与导出 | builder worker 跑 flutter:PATH 与 shell 陷阱 | 已失效:builder 不再调用 flutter，外部命令改为直接 spawn 并补 PATH(ADR-047) |
| P-69 | Docker、部署与生产运维 | Node 服务在容器里当 1 号进程，Nest 优雅停机后退不出，等满宽限期被强杀 | 现行 |
| P-70 | Docker、部署与生产运维 | 服务器缺 buildx 时 compose 退回经典构建器，缓存目录不可用、构建阶段缓存被 image prune 清掉 | 现行 |
| P-71 | Docker、部署与生产运维 | Actions 的 run 步骤里直接 `docker buildx build --cache-to type=gha` 会静默跳过缓存 | 现行 |
| P-72 | Docker、部署与生产运维 | 经 sudo 执行的脚本找不到 /usr/local/bin 下的 docker（secure_path） | 现行 |
| P-86 | Docker、部署与生产运维 | `gh run watch --exit-status` 可能在运行未结束时以非零退出 | 现行 |
| P-87 | Docker、部署与生产运维 | 生成任务进行中部署会重启 agent,在途渠道调用进入待核对且整组失败,不会自动重提 | 现行 |
| P-73 | NestJS 与服务端 | `enableCors` 默认只放行 GET/HEAD/POST，App 的 PUT/DELETE 预检被拒 | 现行 |
| P-83 | NestJS 与服务端 | 草稿作品组装发布包会 400(如尚无剧情线):只读作品上下文的功能不能依赖 `assemblePlayBundle` | 现行 |
| P-84 | NestJS 与服务端 | 结构化输出不支持数值范围与数组长度约束;模型产物 schema 写严格会整单失败 | 现行 |
| P-88 | NestJS 与服务端 | 首帧带人物主体参考(subject_reference)时,image-01 会把中景以上的镜头画成正脸大头照 | 现行 |
| P-89 | NestJS 与服务端 | 图组资产作主体参考时,agent 固定取图组第一张有文件的图(通常是头像),不看槽位 | 已失效:参考随 variant 下发,agent 按槽位取文件(ADR-056) |
| P-90 | NestJS 与服务端 | image-01 提示词里的「立绘」「分层画面」、书名号与引号台词会诱发设定稿、图解版式或画面文字(MiniMax-H3-Image 更甚,会把台词和分段说明画成字幕) | 现行 |
| P-91 | NestJS 与服务端 | 非强制结构化渠道(MiniMax)只看得到 jsonFields 文字说明,说明里没列全的嵌套字段会被漏掉,整次校验失败成 502 | 现行 |
| P-92 | Docker、部署与生产运维 | 运行镜像按手写名单复制各包 dist,新增包依赖后容器起不来 | 现行 |
| P-93 | NestJS 与服务端 | 推理型模型的思考计入输出上限,一次写多套结构化结果会被截断 | 现行 |
| P-94 | 播放器与导出 | 电脑端 App 的播放器在发布通用壳时编译进去,之后改的播放器功能(如对白配音)导出 App 里没有 | 现行 |
| P-95 | Docker、部署与生产运维 | 本地 `pnpm dev` 时 tsup watch 启动先清空 dist,下游包同时构建读不到类型,本地服务起不来 | 现行 |
| P-96 | Web UI 与 React Flow | 页面脚本没加载出来(如开发服务缓存坏了)时,表单退化成浏览器原生 GET 提交,密码进网址 | 现行 |
| P-74 | 播放器与导出 | iOS WKWebView（Tauri）里 `window.confirm` 不弹窗、恒返回 false | 现行 |
| P-75 | 播放器与导出 | iOS 横竖屏切换后部分文字被自动放大（text-size-adjust） | 现行 |
| P-76 | Web UI 与 React Flow | 侧边面板里的 fixed 浮层被面板的 transform 限制在面板宽度内 | 现行 |
| P-77 | Web UI 与 React Flow | 拖放目标在 dragover 时读不到拖拽数据;常驻工具栏被侧边面板设为不可交互 | 现行 |
| P-78 | Web UI 与 React Flow | 断点只看宽度,手机横屏落进桌面布局;跨设备共用的界面开关在手机上盖满屏 | 现行 |
| P-79 | Web UI 与 React Flow | iOS Safari 输入框字号小于 16px 时聚焦整页放大且不还原 | 现行 |
| P-80 | Web UI 与 React Flow | iOS Safari 长按不派发 contextmenu,画布右键菜单在 iPhone 上没有入口 | 现行 |
| P-97 | NestJS 与服务端 | 请求日志默认记来源地址:「不记 IP」的接口要排除;中间件里 req.url 已剥掉 /api 前缀,按 originalUrl 判断 | 现行 |
| P-146 | NestJS 与服务端 | 技能的文字变量取名 `images`,换了不带视觉的模型就永远是空的 | 现行 |
| P-147 | NestJS 与服务端 | 并行各写一套的几次调用互相看不到,方向写得笼统时三套是同一套 | 现行 |
| P-148 | NestJS 与服务端 | 分段生成时后一段只拿到前一段的标题,写出来和前面对不上;上下文变多后推理型模型的思考成倍变长 | 现行 |
| P-149 | 播放器与导出 | 视频一直静音播放,自带的声音没有人听到过,文档因此以为视频都无声 | 现行 |
| P-150 | 播放器与导出 | 网页播放页的平台标识固定在左下角,压住标题画面的探索度,在 poster 版式里还盖住入口,点了会回首页 | 已修 |
| P-151 | 播放器与导出 | 安卓 App 在折叠屏内屏上,右上角的摄像头挡住按钮:网页拿到的 `env(safe-area-inset-*)` 四边都是 0 | 已修(待真机确认):壳从系统量好写进 `--aw-inset-*` |
| P-149 | 数据库、迁移与契约 | 周一或 1 号当天改套餐的发放周期,新一期和已发的那份开始时间相同,撞唯一索引被静默跳过,整期不发 | 已修 |
| P-98 | 播放器与导出 | 带保留字体名(RFN)的 OFL 字体不能子集后沿用原名下发,选播放器网页字体前先查 OFL.txt | 现行 |
| P-99 | 数据库、迁移与契约 | 剧本里的主题只写 `source: preset` 与预设 id 不会展开成预设外观,归一化后是默认凌波 | 现行 |
| P-100 | 播放器与导出 | 播放器按地址前缀放行的检查要认导出包地址:Mac/iOS 壳里是 `awpkg://localhost/…`,只认 http(s) 与 `/` 会在导出 App 里静默丢图 | 现行 |
| P-101 | 数据库、迁移与契约 | 发布源快照只收剧本按 `assetId` 引用的资产时,按 provenance 归属的首帧不会进快照,改编作品没有首帧 | 现行 |
| P-102 | Web UI 与 React Flow | 全局 `button.ghost` 给 `graph-btn ghost` 也加上 `width: 100%` 与上边距,弹窗按钮行里把旁边的按钮挤成竖排 | 已修复:`.graph-btn.ghost` 收回自然宽与上边距(2026-11-28) |
| P-103 | Web UI 与 React Flow | `.graph-panel-row` 是两列 grid:组件类单写在它前面会被盖掉,写 flex 属性不生效,第三个子元素掉到下一行 | 现行 |
| P-104 | 播放器与导出 | 形状按钮(`PlayerButton` 非 rounded 取值)只用 `shapedStyle` 的尺寸,不写高度会被压成细条;rounded 主题下看不出来 | 现行 |
| P-107 | 播放器与导出 | 引擎加了新的停顿阶段(如章节结算 `recap`),路径穷举 `paths.ts` 不跟着处理就把后面全报成走不到 | 现行 |
| P-105 | Web UI 与 React Flow | 只在 effect 清理函数里置 false 的挂载标记,开发模式 StrictMode 挂载、卸载、再挂载后一直是 false,异步结果全被丢掉;生产里看不出来 | 现行 |
| P-108 | Web UI 与 React Flow | 编辑器只在首次拿到数据时初始化,回到页面先用缓存初始化、后台重取的新摘要被丢掉,侧栏拿旧意图和旧版本去保存 | 现行 |
| P-109 | 数据库、迁移与契约 | 改编复制来的图组槽位没有 `prompt`(源快照有意不带原作者提示词),资产信息照原样输出,创作端契约要求字符串,解析失败后面板一直停在「生成中」 | 现行 |
| P-138 | 数据库、迁移与契约 | zod 4 的 `.partial()` 照样给省掉的项填 `.default()` 的默认值:「只改给出的项」的写入接口一次改一项,其他项全被冲回默认 | 现行 |
| P-110 | 播放器与导出 | 新流程接管一页的按钮(章节结算接管结局页)时只搬了已知的几个,别的功能挂在那页的按钮(「去关键选择处」)悄悄消失;单功能的测试夹具没有章节,测不出组合 | 现行 |
| P-111 | 播放器与导出 | 壳自检按后缀收媒体,把纹样包声明里的相对文件名也当图片去加载,报出假失败 | 已修复:只收地址(2026-11-29) |
| P-112 | 播放器与导出 | Windows 导出 App 设 `WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS` 或注册表覆盖项都开不了远程调试端口:wry 总会自己设附加参数,浏览器进程只认它 | 现行 |
| P-116 | 播放器与导出 | 拍视频双缓冲槽按视频地址认「这一拍」:同一条视频再次成为当前拍(问询回卡后另一个选项、卡前刚播完的那条、相邻两拍共用)时不重播,剧情停住或这一拍被跳过 | 已修复:槽按每次进入一拍的播放编号认,随壳 0.3.13(2026-11-30) |
| P-117 | 播放器与导出 | 新一拍的视频在翻转成活跃槽之前加载失败,或久载不出(网络挂起),这一拍停住、点不过去 | 已修复:失败即放行并按无视频拍计时,久载不出 8 秒后放行点击,随壳 0.3.14(2026-11-30) |
| P-113 | Web UI 与 React Flow | 分支图布局只沿判定线(图边)分层,不认选择线:分叉全靠选项跳转的作品,选择点之后的节点都落进兜底行,排成一镜一行的楼梯 | 已修复:布局认选择线、算法单源(ADR-065,2026-11-29) |
| P-118 | Web UI 与 React Flow | 分镜页 `project?.variables ?? []` 复发 P-39:作品查询晚于分镜返回时,节点重建 effect 无限循环,整页加载偶发白屏(React #185) | 已修复:变量卡抽成 `useVarCards`、未加载时用模块级空数组,另补 hook 单测与 UI 用例(2026-12-01) |
| P-119 | 播放器与导出 | `bar` 形状按钮不填底,主操作的字却取强调色底上的 `onAccent`:纸面、浅色主题、强调色偏亮的深色主题上「关闭」「继续游戏」几乎看不见 | 已修复:`bar` 主操作字色改用 `ink`,主次靠加粗描边;补全预设、全外形的字色对比度单测(2026-12-01) |
| P-120 | 播放器与导出 | 贴底字幕(`strip`)上沿的淡入按整条高度的百分比算:一拍里对白有三四行时,最上面一行落在淡的那段,亮画面上读不清 | 已修复:淡入是固定高度的单独一段,文字只落在够实的底上(2026-12-01) |
| P-121 | 播放器与导出 | 给带回廊全景位图的纹样包升图形版本时只改了 `version`:全景按 `packs/<id>/<version>/` 存,新版本目录里没有图,服务端同步不到,回廊退回封面虚化 | 已规避:升版本时把位图复制进新版本目录并在 `sources.md` 登记;纹样包测试核对当前版本目录里有图(2026-12-01) |
| P-124 | Web UI 与 React Flow | 区域守卫 `RequireAccess` 按当前路径查权限、又包着整个创作端壳:每切到一条没查过的路径,侧栏和主内容一起换成加载态,点侧栏像整页刷新 | 已修复:新路径的结论回来前沿用上一条的结论;作品内各页首屏数据另做预取(2026-12-08) |
| P-125 | Web UI 与 React Flow | 位图九宫格用 `border-width` 给切片宽度:元素比两端切片之和还小时,边框把元素撑大、溢出到相邻界面(人名题卡的面板边框压到字幕框) | 已修复:统一走 `nineSlice()`,边框宽度为 0、宽度写进 border-image-width,浏览器按比例缩小(2026-12-09) |
| P-126 | Web UI 与 React Flow | 播放器字距按中文调，英文界面照搬成「C o n t i n u e」；界面语言与作品内容语言不同，不能按界面语言整页换字距 | 已修复：字距乘 `--aw-track`，按最近的 lang 取值（中日韩 1、其他 0.2），作品内容按文字带 lang（2026-12-10） |
| P-127 | Web UI 与 React Flow | 播放器里的长度上限按字数算（图鉴名称 8 个字）：英文同样 8 个字母只剩「People o」；作品名写死字号，英文长名折成三四行把标题菜单挤到探索条上 | 已修复：长度一律按显示宽度（中日韩 1、拉丁 0.5，`displayWidth()`）；作品名实测行数，超过两行按比例缩字号（2026-12-10） |
| P-128 | Web UI 与 React Flow | 形状按钮的端饰按按钮全高缩放：选项字多折成两三行时按钮变高，端饰跟着放大、向内压到字上（英文选项尤甚） | 已修复：端饰按 `min-height`（单行高度）定大小，按钮再高也不变（2026-12-10） |
| P-129 | Web UI 与 React Flow | 形状按钮里的选项（深海等位图铭牌）英文一长折成两行，前面的「▸」「🔒」单独占一行、文字被挤到下一行 | 已修复：按钮里直接写的文字包成从零宽起排、最宽到整句的一段（`flex: 1 1 0%` + `max-width: max-content`），与标记同排、在自己的宽度里折行（2026-12-11） |
| P-81 | Web UI 与 React Flow | 小屏把内层滚动区改成只横向滚或嵌进外层滚动后,残留的 `overscroll-behavior: contain` 截住竖划(「第一下能划,之后划不动」) | 现行 |
| P-82 | Web UI 与 React Flow | 全局 `label` 规则是纵向 flex:复选框行会变成「框在上、字在下」并居中 | 现行 |
| P-132 | Web UI 与 React Flow | next-view-transitions 在每次 popstate 都开转场、等路径变了才收尾:只改查询串的后退(关 ?edit= 弹层)让页面停在截图上几秒,然后报 DOM update timeout | 已绕开:SearchOnlyPopstateGuard(2026-12-17) |
| P-133 | Web UI 与 React Flow | 受控 React Flow 节点不回写 dimensions 变更时,节点永远没有 measured,`useNodesInitialized()` 一直是 false,首屏 fitView 不跑 | 现行 |
| P-140 | Web UI 与 React Flow | 自己用指针事件做拖动、到了移动阈值才 `setPointerCapture`:指针一快就已经离开按钮,或者浏览器先对指针下面的链接起了原生拖放,随后发 `pointercancel`,拖动被吞掉 | 现行 |
| P-134 | Docker、部署与生产运维 | `stat -c '%Hd %Ld'` 要 coreutils 9;生产的 Rocky 9 是 8.32,原样输出 `?d`,按 /proc/locks 认锁永远判成没人占 | 已修复:设备号从 `%d` 按 glibc 的 major()/minor() 拆(2026-12-18) |
| P-135 | Docker、部署与生产运维 | `set -o pipefail` 下 `tail -c +N 文件 \| head -c M` 跟一个还在变长的日志:head 读够就关管道,tail 报 Broken pipe,整个脚本提前退出 | 已修复:先 `head -c 总长 文件` 再 `tail -c +N`(2026-12-18) |

## 详情

### 依赖、构建与类型检查

#### P-01 · pnpm 10 默认拦截依赖的构建脚本
- 症状:esbuild 装完不跑 postinstall,tsup 直接失败。
- 根因:pnpm 10 的安全默认。
- 对策:根 package.json `pnpm.onlyBuiltDependencies` 白名单(现有 esbuild / @tailwindcss/oxide / unrs-resolver);新增被拦截的包要补。

#### P-02 · exports-only 包与 TS Node10 解析不兼容
- 症状:server(CJS, moduleResolution Node10)报 TS2307 找不到库包。
- 根因:Node10 只认顶层 `main`/`types`,不读 `exports`。
- 对策:所有库包必须同时有顶层 `main`/`types` 兜底 + `exports` 映射(新建库包照办)。

#### P-03 · verbatimModuleSyntax 强制 type-only import
- 症状:next build / tsc 报错。
- 对策:类型一律 `import type { X }`(server tsconfig 关闭了该选项,可值/类型混写)。

#### P-11 · TS 对「export const = 复杂表达式」的声明发射会急切求值
- 症状:运行时与源码层 `z.infer` 推导完全正确,但产出的 d.ts 里派生 schema 变成 `ZodType<Buffer>`(drizzle-zod 条件链对 text 列的分支),下游消费者编译失败。
- 根因:类型别名原样惰性发射,而 const 表达式的类型在发射时被求值,踩中 drizzle-zod 内部条件类型的分支(与 drizzle-orm 0.44/0.45 版本无关,降级无效)。
- 对策:导出 schema 一律显式注解 `z.ZodType<T>`,T 用引用导出符号的惰性别名(`Omit<InferSelectModel<typeof users>, ...> & {...}`);现例:@qianmu/api 的 PublicUserSchema。

#### P-21 · 大规模改名(包名/路径)后必须强制干净重建
- 症状:改名 + pnpm install 后构建「成功」,但 dist 里仍是坏 emit(装饰器语义错误/旧模块路径),dev watch 反复崩溃。
- 根因:tsconfig extends 解析与增量构建信息在包更名窗口期不一致,tsc watch 基于旧配置的增量状态继续产出坏文件;node_modules/@actiwave/* 符号链接建立前后的两次构建产物混存。
- 对策:改名提交里一律 `rm -rf */dist .turbo` 后全量重建;重启前清 turbo daemon(`turbo daemon stop`),否则其缓存的旧包图会按 @qianmu 旧名起任务。**补充(2026-09-06 实测):目录更名且旧路径(或其软链)消失后,长驻的 turbo daemon 仍按旧绝对路径 spawn 任务,而 tsc/tsup 会自动 mkdir 输出目录——于是在旧路径凭空长出只含 `dist/` 的假目录,产物分家、dist 写竞争随机失败(重启 dev 栈时爆发)。处置:`turbo daemon stop` + 清各处 `.turbo` + 删除假目录后重来;软链按 AGENTS.md 约定清理前先确认 daemon 已停。**

#### P-29 · EdgeProps 类型上没有 curvature;每批提交前必须 tsc --noEmit
FlowEdge 里写了 `curvature: props.curvature`,本地没跑 tsc,部署生产构建才炸(next build 的 worker 报 TS)。curvature 是 `getBezierPath` 的参数,不在 `EdgeProps` 上,不传即用默认值(与 RF 引擎渲染一致)。同一教训两次(P-24 同族):**改动跨包(dsl/api/server/web)的批次,提交前逐包 `tsc --noEmit`,别把类型检查留给生产构建**。

#### P-33 · tsup 增量构建对新增 entry 会漏产物(旧 dist 残留)
- 症状:给 packages/db 的 tsup entry 新增 src/client.ts 后构建"成功",dist 里只有 client.d.ts/client.d.cts 没有 client.js;消费方(agent)启动 ERR_MODULE_NOT_FOUND。
- 根因:clean:true 只在 entry 集合变化时未触发全清(旧 dist 里的 dts 被 dts 阶段复写,js 阶段增量判定跳过)。
- 对策:改 entry 后先 `rm -rf dist` 全量重建一次;CI/部署镜像层是全新构建不受影响,本地 dev 最容易踩。

#### P-43 · e2e(vitest/swc)全绿 ≠ tsc 构建通过:server 改动后跑 `pnpm --filter @actiwave/server... run build`
- 症状:本地 e2e 99 全绿,生产 Docker 构建 `tsc -p tsconfig.json` 直接失败(worksBundle 控制器返回类型没跟上信封改造)。
- 根因:vitest 用 unplugin-swc 不做类型检查,dev 用 tsc watch 增量发射也不阻断;只有干净构建的 tsc 才暴露类型错。
- 对策:apps/server 源码改动后,提交前跑 `pnpm --filter @actiwave/server... run build`(P-30 的库包版姊妹条,apps 面同样适用)。

#### P-44 · 常驻 `tsup --watch` 会把 git stash/checkout 窗口里的旧 src 编进 dist(「dist 与 src 不一致」幽灵)
- 症状:`pnpm build` 明明成功,几分钟后 dist 又变回旧内容;消费方(agent/vitest)报「xxx is not a function」,而 .d.ts 却是新的(dts 与 js 产物来自不同次构建)。
- 根因:`pnpm dev` 的 turbo 常驻给每个库包挂着 `tsup --watch`;用 `git stash` 验证基线(或任何切分支/checkout)时,watcher 在窗口内用旧 src 重建并覆盖 dist;pop 回来后 watcher 未必再触发(touch 不改内容时部分 watcher 不响应)。
- 对策:①验证基线优先用 `git stash` 以外的方式(如 worktree);②stash/pop 后对涉改库包强制 `pnpm --filter <pkg> build` 并 grep dist 关键符号;③遇到「.d.ts 新、.js 旧」直接判定为 watcher 覆盖,手动重建。
- 补充(2026-11-28,apps/server 的 `tsc --watch`):对单个文件 `git stash push` 再 `pop` 后,server 的 tsc watch 对这个文件永久失聪——之后的编辑、`touch` 都不触发编译(`lsof` 看不到它打开这个文件,其余文件都在);更糟的是库包 dist 一变,tsc 会用内存里的旧源码重新输出这个文件,把 dist 悄悄写回旧代码。根因在 TypeScript 5.9 的 macOS 逐文件监听:git 用「删掉再新建」换文件,tsc 收到 rename 事件时若文件恰好不在,就改挂「等文件出现」的轮询监听,而这种监听只认「新建」事件;若轮询开始前 git 已把文件建好,就再也收不到「新建」,后续的「修改」全被忽略。对策:`apps/server/tsconfig.json` 设 `watchOptions.watchFile: "useFsEventsOnParentDirectory"`,改为按目录监听、按文件名分发,没有可丢的逐文件监听;已失聪的进程只能重启(`./scripts/run.sh --action=restart`)。验证基线的规矩不变:别对 dev 栈正在监听的源码用 `git stash`。

#### P-45 · agent 包改动后跑 `pnpm --filter @actiwave/agent typecheck`(e2e 不覆盖它)
- 症状:ADR-029 落地时 agent 两个 worker 里 `string | null` 传给 `string | undefined` 参数的 TS2322 一直存在,e2e 99 全绿照跑(swc 转译不做类型检查),直到 ADR-030 才被 agent typecheck 翻出来。
- 对策:改动 apps/agent 后把它纳入验证环(P-30/P-43 的 agent 面姊妹条);worker 收 loadImageDataUrl 的 `string | null` 一律 `?? undefined` 收敛。

#### P-130 · Next 15.5 自带的 React 有水合「重放」bug,偶发 React #418(2026-12-14)
- 现象:生产构建下整页打开(不是站内跳转)偶发 `Minified React error #418`(args HTML),路由、窗口尺寸都随机,同一页刷新就好;本地 `ui-acceptance.pw.ts` 的「all route families…」约每 300 次打开 2–6 次,main 上同样时好时坏。出错后 React 丢掉服务端 HTML、整页在浏览器重画(会闪一下,首屏变慢)。
- 根因:React 的 bug,不是业务代码。页面主体(服务端组件)经 RSC 流送达;浏览器水合到 `SiteFrame` 里的 `div.site-content` / `div.admin-main` 时,主体那段流还没到,React 先挂起,等它到了再「重放」这个 div。重放时没把水合游标退回来,div 又从自己的第一个子节点认领一次:子节点是 `<main>` 就直接 #418;子节点恰好也是 div(创作端守卫的 `div.loading`)就错位认领,下一层的 `div.loading` 再报 #418。是否触发只看 HTML 流和脚本谁先到,所以随机。react-dom 19.3 的 `replaySuspendedUnitOfWork` 重放 HostComponent 前先把游标退回元素自身,修掉了;Next 15.5 自带 `19.2.0-canary-0bdb9206-20250818`,到 15.5.29 都没带上。
- 对策:升级到 Next 16(ADR-075),自带的 React 19.3 canary 已含修复。以后再遇到随机 #418,先看自带 React 的 `replaySuspendedUnitOfWork` 有没有 `fiber === hydrationParentFiber` 这段。排查方法:`next build --no-mangling`,在独立部署副本的静态 chunk 里给 `throwOnHydrationMismatch` 插日志,打出 fiber 链与 `nextHydratableInstance`;游标指向「正在水合的元素自己的第一个子节点」就是这个 bug。

#### P-137 · tsup 打包带 `sideEffects` 白名单的依赖(Pi)时,esbuild 删掉模块初始化调用,运行时报「不是构造函数」(2026-12-19,ADR-086)
- 症状:`packages/assistant-kernel` 把 `@earendil-works/pi-ai` 打进 dist 后,一跑就是 `TypeError: ModelsImpl is not a constructor`;源码直接跑(vitest)一切正常。
- 根因:Pi 的 package.json 用 `sideEffects` 白名单标了哪些文件有副作用。esbuild 打包时把 ESM 转成 `__esm` 懒初始化,又按这个标记认定某些 `init_xxx()` 调用没有副作用而删掉,类在用到时还没初始化。
- 对策:适配包的 tsup 配置里 `esbuildOptions(o) { o.ignoreAnnotations = true }`,不理会 `sideEffects` 和 `/* @__PURE__ */` 标记(包体几乎不变)。升级 Pi 或换打包器后,用 dist(ESM 和 CJS 各一次)跑一轮 scripted 模型确认能用,不要只跑源码的单测。

### NestJS 与服务端

#### P-04 · tsx(及一切 esbuild 系)不发装饰器元数据
- 症状:NestJS 构造注入全部 undefined,guard 里 `this.reflector` undefined、500。
- 根因:esbuild 不产出 `design:paramtypes`。
- 对策:server dev 用 tsc watch + node watch(`scripts/dev.mjs`);vitest 配 unplugin-swc。**server 禁用 tsx 跑应用**(seed 等无 DI 脚本仍可用)。

#### P-05 · DI 注入的类必须值导入
- 症状:"Nest can't resolve dependencies ... Function at index [0]"。
- 根因:`import type { X }` 让该构造参数元数据变成 `Function`。
- 对策:注入类用值导入(`import { UsersService, type PublicUser } from ...`);先用 tsc 产物排查(P-04 会把它掩盖成 undefined)。

#### P-36 · drizzle 把驱动错误包进 cause:唯一约束冲突的 code 在 err.cause.code
- 症状:`insert` 撞唯一索引后 catch 里读 `err.code` 是 undefined,23505 分支永远走不到(表现为本应 400 的重名请求变成 500)。
- 对策:判冲突要两层都看:`codeOf(err) === "23505" || codeOf(err.cause) === "23505"`(见 assets.service.ts isUniqueViolation)。drizzle 运行时异常普遍有 cause 包装,凡按驱动错误码分支的都要检查 cause 链。

#### P-38 · NestJS 模块循环依赖:初始化即崩且错误几乎无信息
- 症状:vitest 全套挂在 NestFactory initialize,只有 Native stack trace + "Channel closed",没有任何 "can't resolve dependencies" 文案,极易误判为测试基建坏了。
- 根因:ProjectsController(ProjectsModule)注入 PublishingService,而 PublishingModule 又 imports ProjectsModule——模块环。Nest 在初始化期直接 abort,不给出 DI 诊断。
- 对策:跨模块的能力收进被依赖方(发布/下线逻辑放 ProjectsService,publishing 模块只留 works 匿名查询),模块图保持无环;设计新模块时先画 imports 方向。

#### P-47 · generateStructured 对空响应未防护:模型偶发空 content → JSON.parse("") → 500,UI 静默失败
- 症状:拍级「✨ AI 生成」连续两次无任何填充也无报错提示;server 日志 `ExceptionsHandler SyntaxError: Unexpected end of JSON input at generateStructured`(packages/llm/src/types.ts)。同 skill 同模板其他拍全部正常,纯渠道偶发(MM3 chat 空输出)。
- 根因:`raw.slice(start, end + 1)` 在无 `{}` 时得到 `""`,`JSON.parse("")` 抛裸 SyntaxError;路由层把它当未知异常 500,前端 SSE/请求失败后不展示错误。
- 对策(待修):`start === -1 || end <= start` 时抛带语义的 Error(「LLM 未返回可解析 JSON,请重试」),路由映射 502/503 + 前端 toast;调用侧可一次自动重试。临时绕过:换用「⚙ 自动拼接」或再点一次。

#### P-59 · skill 路由复制带 max_tokens 压过代码默认(2026-09-12,ADR-038 落地)
- 症状:向导 design 段反复 `finish=length completion_tokens=4000` 截断——请求的 28000 没生效。
- 根因:参数三级优先(skill 覆盖>**路由**>代码默认);onModuleInit 复制路由时把 profile.expand 的 max_tokens=4000 一并带了过去,压过向导 skill 的代码默认 28000。
- 修复:复制只带 model_id(max_tokens/temperature 置 NULL);排查手段:generateStructured 错误消息带 finish_reason+completion_tokens,一眼定位。

#### P-60 · 推理模型(M3)结构化生成三连坑(2026-09-12,ADR-038 落地)
- ①思考段与正文共享 max_tokens:单次大 JSON 任务(wizard.story 未拆段时)思考吃满预算,正文为空;拆成 shots/endings 两段后稳定。
- ②`<think>` 可能不闭合:stripThink 原正则只剥成对标签,未闭合(截断在思考内)时思考文本混进 JSON 候选扫描,报出「JSON 非法」误导;补未闭合尾段剥除,与 ThinkFilter.end() 流式语义对齐。
- ①的复发(2026-11-29):新技能 `chapter.recap` 代码默认只给 4000,路由到 M3 后线上 `finish=length completion_tokens=4000`,AI 起草结算 502。凡是会路由到 M3 的新技能,`maxTokens` 起步 8000,产物长的给 12000。
- ③流式聚合偶发断流:chat() 的 stream:true 聚合在长思考输出上随机时长截断(候选 0);新增 MiniMaxProvider.chatDirect 非流式直取,generateStructured 优先走(内层出站连接不过 CF,无空闲掐断顾虑)。
- 另:generateStructured 从「首{末}切片」改为**候选制**(字符串感知顶层括号平衡扫描,首个过 schema 者胜出)——多对象/尾随文本下旧切片必坏。

#### P-61 · 全局异常过滤器两坑:content-type 未重置 + Fastify 原生错误(2026-09-16,ADR-041)
- ①路由带 `@Header("Content-Type", "text/html")`(如 docs UI 页)时,过滤器 `res.status(404).send(json对象)` 会被 Fastify 按 text/html 序列化失败 → 实际 500。**过滤器发错误响应前必须显式 `.header("content-type","application/json; charset=utf-8")`**。
- ②过滤器只认 `instanceof HttpException` 会把 Fastify 原生错误误 500:multipart 超限(PayloadTooLargeError,413)、body 解析错误(400)等带 `statusCode` 属性但不是 Nest 异常。兜底读取 `err.statusCode`(400-599 区间)透传。

#### P-62 · 日志/队列依赖的两处版本形态(2026-09-16,ADR-041)
- pino-http v11 的 TS 类型无 `autoLogging.ignorePaths`,用 `ignore: (req) => req.url === …` 谓词替代(运行时行为一致)。
- pg-boss v10 `work()` 无 teamSize(v9 概念):并发消费 = 对同一队列**多次注册 worker**(多次 `boss.work(name, …)`),queue 包 `on(spec, handler, { teamSize })` 封装了该差异。

#### P-73 · `enableCors` 默认只放行 GET/HEAD/POST(2026-11-21)
- 现象:移动端 App 登录后云存档不上传、屏蔽与注销无反应;服务端日志只有 OPTIONS 204,没有后续 PUT/DELETE。
- 根因:@fastify/cors 的 `methods` 默认是 `GET,HEAD,POST`。网站同源不走预检,所以只有跨域来源(App 的 WebView)会撞上。
- 对策:`app.setup.ts` 显式列出 `methods`;`client-app.e2e.test.ts` 断言 App 来源的 PUT/DELETE 预检。

#### P-83 · 草稿作品组装发布包会 400:只读上下文的功能不能依赖它(2026-11-23)
- 现象:新建后还没有剧情线的作品,点「为本作生成」主题直接 400「storylines: 至少需要一条剧情流」。
- 根因:`assemblePlayBundle` / `playdata` 带发布校验,结构不完整时抛 `BadRequestException`;AI 主题只是借它取简介、结局名和图片地址。
- 对策:这类功能捕获 400 后退回只用作品行的文字信息(`ThemesService.generate`);需要完整校验的场景(发布、试玩)才让 400 透出。

#### P-84 · 结构化输出的 schema 写宽,范围交给归一兜底(2026-11-23)
- 现象:主题候选 schema 若带颜色正则、数值上下限、`length(3)`,结构化输出渠道会忽略或报不支持,非结构化渠道(MiniMax)的回复又常有越界值,`generateStructured` 校验失败导致整单 502。
- 根因:Claude 结构化输出只支持 JSON Schema 子集(数组只支持 0/1 的最小长度,不支持数值范围);提示词约束的渠道没有任何保证。
- 对策:模型产物 schema 只用字符串、数字、枚举等宽松类型,写清 `describe`;再由领域归一函数修正(主题用 `normalizeTheme` 回落默认并记录 `dropped`),数量在代码里截取。严格 schema 留给接口入参与存储。

#### P-88 · 人物主体参考会把中景以上的首帧画成大头照(2026-11-24)
- 现象:分镜首帧带上人物定妆照(`referenceAssetId` → MiniMax subject_reference)后,景别写「全景」「中景」的镜头也几乎都变成正脸头像,场景与构图丢失。
- 根因:image-01 的主体参考优先保证人脸,显著压过提示词里的景别与构图描述。
- 对策:只在近景、中近景、特写类镜头带人物参考;中景以上靠文字描述人物外观,一致性稍弱但构图正确。
- 补充(2026-11-25):带参考的近景若需要动作入画(伸手、按门锁),提示词写明「中近景，腰部以上」并点名要入画的手或道具(「手臂清晰入画」「手与门锁清晰入画」),人脸一致与构图可以兼得;只写「近景」时仍会退化成头像。
- 落地(2026-11-25,ADR-056):`frameReferencePlan` 按景别决定——近景、中近景、特写、大特写、半身景、头肩景带参考,其中近景、中近景、半身景再追加「中近景,腰部以上」与手和道具入画的约束;中景及更远不带。首帧批量照此执行;分镜页单拍的「自动」参考同样按景别,手动指定参考时只追加约束、不替作者去掉参考。

#### P-89 · 图组作主体参考时总是取第一张(2026-11-25)
- 现象:实体卡的头像槽位来自 AI 图组,用它作 `referenceAssetId` 时,不管想参考哪个槽位,出图的人脸都跟着图组里的头像走;头像画坏了,所有带参考的近景一起坏。
- 根因:`apps/agent/src/jobs/asset-ref.ts` 的 `imageKeyOf` 对带 `items` 的资产固定取第一个有文件的条目,不读 `AssetRef.variant`。
- 对策:需要指定参考图时,单独生成一张图(单张资产,不是图组)写进头像槽位,再拿它作参考。根治需要参考接口接收槽位/variant。
- 修复(2026-11-25,ADR-056):参考随 `referenceVariant` / `subjectRefVariant` 下发,`imageKeyOf` 按槽位取文件;设定集返回每个槽位的 `variant`,前端作参考时原样带上。人物参考优先用定妆照(`characterRefOf`)。

#### P-90 · image-01 的几类措辞会诱发设定稿与画面文字(2026-11-25)
- 现象:图组的「单人全身立绘」常出线稿、三视图和带标注的设定稿,甚至动漫风;首帧写「水面上下分层的画面」时两次都出成了带大段文字的「文档」;实体卡简介里的《书名》和「引号台词」也会变成画里的字。
- 根因:这些词在训练语料里多与设定集、图解、海报共现;实体卡简介前 300 字会原样进入图组提示词。
- 对策:提示词写「电影剧照，单一画面」「写实真人肖像照」,并明确「不能出现任何文字、字幕、标注或水印」;实体卡填「外观描述」(`visual.prompt`,2026-11-26 起可编辑),填了图组就不再带简介,只写看得见的外貌,不放书名号和引号台词。
- 补充(2026-12-18):MiniMax-H3-Image 很会画字,AI 图片节点跟随剧本时沿用了拍的视频提示词(带「声音:某某:「台词」」、运镜、秒数),4 张里有 2 张底部出了一大段字幕,「不能出现任何文字」的护栏没压住。跟随剧本的画面提示词改为只取看得见的几段(`assembleBeatImagePrompt`,ADR-026 补充);AI 写的画面提示词本来就不写对白。

#### P-91 · 非强制结构化渠道会漏掉说明里没列出的嵌套字段(2026-11-25)
- 现象:AI 生成主题(`work.theme`)在线上连续返回 502,耗时约 25 秒;日志为 `LLM 结构化输出不符 schema`,三套候选的 `palette.exit`、`palette.idle` 都缺失。这个 502 是服务端自己抛的 `BadGatewayException`,经 Cloudflare 透传,不是源站断开。
- 根因:MiniMax 不支持强制结构化输出,`generateStructured` 只能靠提示词约束,模型看不到 zod schema 里的 `describe`;`jsonFields` 只写了「palette 六色(#rrggbb)」,没列键名,模型按常识猜出 bg/ink/primary/accent 四个,两个项目专有的键(exit、idle)每次都漏。另外该路由的模型(MiniMax-M3)不支持图片输入,附图被静默忽略,只用了文字。
- 对策:json 技能的 `jsonFields` 说明要把嵌套对象的键名和含义逐个写出,不能只写数量;从属字段在 schema 里设为可选,由服务端推导补齐(主题的 exit/idle 由主色推导,见 `packages/theme/src/ai.ts` 的 `fillSecondaryColors`),别让一个次要字段让整次付费调用作废。

#### P-97 · 请求日志默认记来源地址,「不记 IP」的公开接口要单独排除(2026-11-27)
- 现象:游玩埋点(ADR-062)承诺不记 IP、不记账号,但表里不存不等于没记:pino 请求日志每条都带请求头里的 `x-forwarded-for`,通用 `request()` 还会自动附上登录令牌。上线后发现 `autoLogging.ignore` 对埋点和 `/api/health` 都没生效。
- 根因:nestjs-pino 的中间件挂在全局前缀 `/api` 下,middie 把 `req.url` 的前缀剥掉了(`/api/health` → `/health`),按 `req.url === "/api/health"` 判断永远不成立;日志里显示的 url 来自 `originalUrl`,所以看不出来。
- 对策:不记日志的路由集中在 `common/quiet-requests.ts`,按 `originalUrl ?? url` 判断,有单测;改完在本地 `tmp/dev.log` 里实际请求核对一次。前端埋点用单独的 `api.worksPlayEvents`(不带令牌、`credentials: "omit"`、keepalive)。限频只用来源 IP 的摘要在进程内存里计数。以后新增同类匿名统计接口照此处理。

### Node 运行时与模块解析


#### P-92 · 运行镜像按手写名单复制各包 dist,新增包依赖后容器起不来(2026-11-26)
- 现象:整改批次部署后 server 与 agent 反复重启,API 中断约 12 分钟(13:36–13:48 UTC)。agent 报 `Cannot find module '/repo/packages/generation/node_modules/@actiwave/dsl/dist/index.js'`,server 报 `MODULE_NOT_FOUND … @actiwave/generation`。CI、本地 build 与测试全绿。
- 根因:`apps/{server,agent,builder}/Dockerfile` 运行阶段用 `COPY --from=build …/dist/` 逐包复制产物,名单是手写的;`pnpm install --prod` 只建链接不产出 dist。2.4 让 `generation` 依赖 `dsl`、server 直接依赖 `generation`,名单没跟着改。CI 不构建 Docker 镜像,发现不了。
- 对策:给某个包新增 `@actiwave/*` 依赖时,同步检查三个 Dockerfile 的 dist 名单,按依赖闭包补齐;改动涉及包依赖的批次,部署前本地 `docker build` 并试起一次(连不上库报 ECONNREFUSED 而不是 MODULE_NOT_FOUND 即可)。部署脚本发现容器不健康时不会回滚,要人工处理。

#### P-93 · 推理型模型的思考计入输出上限,一次写多套结构化结果会被截断(2026-11-26)
- 现象:AI 主题在真实渠道验收时约 65 秒后失败,日志 `finish=length completion_tokens=8000`,原文开头是正常的 JSON,但一套完整方案都没写完。
- 根因:MiniMax-M3 的 `<think>` 推理段内联在 content 里,适配器会剥掉,但它占用 `max_tokens`。`work.theme` 一次要写三套方案,推理长一点就把 8000 用完。直接加大上限不行:输出速度约 120 token/秒,翻倍会超过 Cloudflare 100 秒上限(ADR-055)。
- 对策:按方向拆成并行的几次调用,每次只写一套(`AI_THEME_DIRECTIONS`),耗时约等于一次调用,某个方向失败不影响其余。其他用推理型模型的结构化技能,单次输出也要留出推理的余量。
#### P-94 · 电脑端 App 的播放器随通用壳发布时编译,之后的播放器改动导出里没有(2026-11-26)
- 现象:《海底两万里》v3 已带对白配音,导出的 Mac App 里没有说话声;网页端正常。导出包里 4 个 mp3 都在,剧本里也有 `voices`。
- 根因:导出 = 通用壳 + 注入 content/(ADR-047),壳里的 `runtime-core` / `runtime-react` 是发布 Shell Release 时编译进去的。壳 0.1.0 发布于 2026-11-20,对白配音(ADR-058)是 11-25 加的。之前的文档只写「改了 `apps/shell` 才重发壳」,播放器包的改动不会触发。
- 对策:`apps/shell` 及其依赖的包(`runtime-core`、`runtime-react`、`theme`、`dsl` 等)有面向玩家的改动时,提升 `apps/shell/src-tauri/tauri.conf.json`、`Cargo.toml`、`Cargo.lock` 的版本号,运行 `pnpm shell:stamp` 并提交,推送后运行 Shell Release,再部署让 builder 换上新壳,已导出的作品要重新导出。CI 的 `pnpm check:shell` 会拦住忘了这一步的提交:它对壳前端构建产物和原生代码算指纹,和 `apps/shell/shell-stamp.json` 对不上就失败;只改注释、测试或没打进壳的代码不会触发。确认改动对玩家没影响时可用 `pnpm shell:stamp --same-version` 只更新指纹。
- 补充(2026-11-29):顺序必须是先升版本号、再构建、再盖章。壳前端把 `tauri.conf.json` 的版本编进产物(`__APP_VERSION__`),先 `pnpm build` 后升版本再盖章,盖的是旧版本产物的指纹,本地 `check:shell` 能过,CI 重新构建后对不上(0.3.11 第一次推送就这样失败)。`shell:stamp` 现在发现产物里没有当前版本号时直接拒绝。
- 补充(2026-11-29,P-114 → P-115):P-114 时发现壳经 `@actiwave/api` 把 `@actiwave/db` 的表定义打进了产物,只改服务端的表(如加一列)也会让指纹变化。P-115 已把表定义切出壳产物:现在只改服务端的表,壳的产物和指纹都不变。改了契约用到的列(`packages/api/src/derive/table-views.ts` 里列出的,如 `users` 的对外字段)仍会改变指纹,这类改动通常玩家看不到,确认后用 `--same-version`。
- 补充(2026-12-01):盖章前要跑完整的 `pnpm build`,不要只跑 `pnpm --filter @actiwave/shell build`。壳通过 `dist` 引用 `theme`、`runtime-react` 等包,只构建壳会用磁盘上现成的(可能过时的)包产物;turbo 的完整构建会先把各包的 `dist` 重建或按缓存恢复到与源码一致。0.3.18 第一次推送就因此在 CI 的 `check:shell` 失败,重新完整构建后用 `--same-version` 补盖(该版本尚未发布)。
#### P-95 · tsup watch 启动时清空 dist,本地 `pnpm dev` 偶发起不来(2026-11-26)
- 现象:`./scripts/run.sh --action=restart` 后 server 与 web 60 秒未就绪,日志里 `@actiwave/api:build` 报找不到 `@actiwave/dsl` 的类型、`runtime-react` 找不到 `@actiwave/theme`。重跑有时好有时不好。
- 根因:`turbo run dev` 里上游包的 `tsup --watch`(持续任务)与下游包的 `build` 同时进行;各包 tsup 配置 `clean: true`,watch 一启动就先清空自己的 dist,下游此刻去读类型就失败。
- 对策:各包 `tsup.config.ts` 改为 `clean: !options.watch`(tsup 配置写成函数),watch 只覆盖不清空;一次性构建(CI、镜像)仍然先清空。
#### P-96 · 页面脚本没加载时,表单按浏览器默认 GET 提交,密码进网址(2026-11-26)
- 现象:本地 Next 开发服务的 `main-app.js` 返回 404,登录页显示正常但点「登录」没反应,网址变成 `/login?username=…&password=…`。
- 根因:表单只写了 `onSubmit`,没有 `method`;React 没接管时浏览器按默认的 GET 提交,字段拼进网址,会留在浏览器历史和服务日志里。
- 对策:含密码的表单一律写 `method="post"`(登录、注册、账号页、后台用户卡、模型配置已改)。脚本 404 的来源见 P-31。
#### P-06 · Node 22 运行时读 package.json 的 `exports`
- 症状:生产镜像里 require 库包报 MODULE_NOT_FOUND(缺 react 等浏览器依赖)。
- 根因:顶层 `main` 只救 TypeScript 的 Node10 解析,救不了运行时;运行时按 `exports` 取入口。
- 对策:**库包默认导出 = 纯 Node 安全内容;浏览器/react 内容走 `./client`、`./react` 子路径**(现例:@qianmu/api)。

#### P-20 · postgres 包无 require 条件,default 导入随 Node 版本崩溃
- 症状:`postgres_1.default is not a function`,server/seed 一启动即崩;此前同一份代码与编译产物一直正常。
- 根因:postgres@3.4.9 的 exports 只有 `import`/`default` 条件、无 `require`。Node ≤23.2 的 `require()` 会命中 `import` 条件(require(esm)),拿到带 `default` 的 ESM 命名空间;Node 23.3+/22.13+ 改为只认 `default` 条件,拿到裸 CJS 函数,`.default` 变 undefined。代码与 emit 都没变,是运行时解析变了(本项目即 Node 升到 24.19 后触发)。
- 对策:CJS 运行时里对「无 require 条件的包」的 default 导入用命名空间兜底:`import * as m from "x"; const fn = m.default ?? m`(apps/server/src/infra/db/client.ts);新增依赖前查其 exports 是否含 require 条件。

#### P-136 · Node 内置 fetch 建连只等 10 秒,国内对象存储上的产物下不来(2026-12-18)
- 现象:MiniMax-H3-Image 出图成功、已扣费,四张图一直停在「转存中」,日志只有 `fetch failed`。
- 根因:渠道返回的签名链接在国内对象存储(SenseCore OSS,cn-yc-01);从美国的生产服务器建连要 6~25 秒,还常丢包。Node 内置 fetch(随 Node 打包的 undici)建连超时固定 10 秒(`UND_ERR_CONNECT_TIMEOUT`),外层 `AbortSignal.timeout` 只能缩短不能放宽;偶尔连上了,120 秒的整次限时又不够下完。每 30 秒重试一次也是一样,直到链接过期变成 403、进入待核对。
- 对策:`apps/agent/src/jobs/artifact-download.ts` 用 `undici` 包自己的 `fetch` 加专用 `Agent`(建连 60 秒,等响应头和两段数据之间各 120 秒,整次 10 分钟,在队列任务 15 分钟过期之内),错误信息带上 cause 链里的错误码。不要把 `undici` 包的 Agent 传给内置 fetch(两边版本不同)。以后接新渠道,先从生产服务器 `curl -w` 测一下它产物链接的建连时间。补充:放宽后仍下不来(美国到这个对象存储十次握手零成功、还会被重置),最终办法是新加坡中转代下(ADR-081)。

### 数据库、迁移与契约

#### P-10 · zod v4 的 `.options` 是数组不是元组
- 症状:`pgEnum(name, enum.options)` 报 TS2769。
- 对策:枚举值用 `as const` 值元组作源头(packages/db/src/enums.ts),zod `z.enum(元组)` 与 pgEnum 都从它展开。

#### P-18 · 端点对象的 path 是模板,客户端不能直接当 URL 用
- 症状:浏览器控制台请求打到 `/api/xxx/%7Bid%7D`(字面量 {id} 的 URL 编码),服务端 uuid 校验拒为 400;无参数的接口(列表)正常,带路径参数的接口(详情/更新/删除)全坏。
- 根因:端点聚合重构时把 `apiPaths.adminUser(id)`(函数,填参)误换成 `endpoint.path`(模板字符串 `/api/admin/users/{id}`),id 参数被静默丢弃——签名还在,编译不报错。
- 对策:契约提供 `fillPath(template, params)`(替换占位 + 编码,缺参即抛),客户端一切带路径参数的请求必须经它;回归测试断言请求 URL 含实际 id 而非 %7B 字面量(packages/api client.test.ts)。

#### P-28 · zod 默认 strip 未知键 = schema 演进的静默数据丢失(懒迁移永不触发)
Beat schema 拍平重定义后,旧 doc(带 kind 等旧字段)`safeParse` **仍然成功**——zod 默认剥掉未知键,旧行变成全默认值的"合法"新行。依赖 parse 失败触发的懒迁移(ensureShotDoc)永远不执行,旧数据展示成空白行。修:Beat/DialogueLine/Shot 加 `.strict()`,旧结构必须失败走迁移。教训:**schema 演进 + 数据迁移共存时,宽松 strip 是陷阱;strict 才能让"新 schema 认不出的数据"显式失败**。

#### P-30 · 手动改迁移后快照不同步,drizzle-kit generate 会"幽灵重放"
- 症状:0008 手编 SQL 只含 `DROP NOT NULL`,但 `db:generate` 0009 时自动多生成一条相同的 `ALTER c_assets storage_key DROP NOT NULL`——对已 nullable 的列是无害 no-op,却污染新迁移语义。
- 根因:0008 是直接写的 SQL(坑单惯例:线上已执行过),`drizzle/meta/*_snapshot.json` 从未记录该列已 nullable;drizzle-kit 对比的是「最新 snapshot vs 当前 schema」,差额被算进下一个迁移。
- 对策:手编迁移后记得同步 snapshot(diff 太大就接受一次幽灵重放,注释说明);不要把生成的多余 ALTER 手删——下次 generate 还会再吐。

#### P-34 · 存量 slug 风格 AssetRef.assetId 会炸 uuid in 查询
- 症状:codexList 批量查槽位资产 URL,Postgres 22P02(invalid input syntax for uuid)——早期样例 doc 的 assetId 是 `ast_shen_front` 这类 slug 占位,塞进 `c_assets.id`(uuid 列)的 inArray 直接类型错误。
- 根因:DSL 设计期 AssetRef.assetId 是开放字符串;资产系统落地后 id=uuidv7,两代值域在存量数据里共存。
- 对策:查询侧过滤(UUID 正则,非 uuid 视为悬空引用 url=null 宽容降级);新数据一律由采纳回填写入真实 uuid。原则:**开放字符串字段喂给强类型列前必须先过滤值域**。

#### P-42 · drizzle journal 的 when 必须严格递增:手写 when 会让后续迁移在增量库上静默跳过
- 症状:生产部署日志打印「[migrate] 迁移已应用」,但 0013 的列一个都没建,随后 seed 报 `column "selection" does not exist`。本地 dev 一切正常。
- 根因:drizzle migrator 判断「有无新迁移」只比较**数据库最后一条记录的 created_at < journal 最后一条 when** 这一个数。0012 的 when 是手写的整齐整数(比真实时间晚),0013 由 drizzle-kit 真实生成,时间反而早于 0012 → 比较不成立 → 0013 被静默跳过(不报错、不记录)。dev 库是空库全量重放,不走该比较,所以没踩。
- 对策:①手写迁移时 when 必须大于上一条(真实生成则天然递增);②迁移是否真应用**必须验库**(查 information_schema.columns / 迁移表行数),别信「已应用」日志;③生产改 db 包文件后 rsync 无效——migrate 在容器里跑的是**镜像内** COPY 的文件,必须 rebuild server 镜像再跑;④修 journal when 时,已应用该迁移的库要同步 UPDATE `drizzle.__drizzle_migrations.created_at`,否则下次 migrate 会重放报「列已存在」。
- 变体(2026-09-10 二踩,remix 0017):手写迁移把 when 抄成**未来整数**(0016=1789070400000),之后 drizzle-kit 真实生成的 0017(1789053565839)反而早于它 → 在已有 0016 的库(dev/生产)上被静默跳过,报错点却在远处的 `column allow_remix does not exist`(works 查询),离因很远。修法同上:后到的 journal 条目 when 必须调到大于前一条(0017→1789070400001)再重跑 migrate,并验列。教训:**每次手写迁移落 journal 后,下一条 kit 生成的迁移都要复查 when 顺序**;「迁移已应用」日志 ≠ 真应用。

#### P-46 · postgres.js 模板里 `${str}::jsonb` 会 double-encode(存成 jsonb string 而非 object)
- 症状:e2e 用 postgres.js 直插 `values (..., ${JSON.stringify(obj)}::jsonb, ...)` 后,server(drizzle+node-postgres)按 `provenance @> '{"k":"v"}'::jsonb` 查询命中 0 条;直查列发现 `jsonb_typeof(provenance) = 'string'`——列里存的是 JSON 文本字符串,不是对象。
- 根因:postgres.js 对后跟 `::jsonb` 上下文的**字符串**绑定参数做了智能序列化(字符串再编码一次成 jsonb string);drizzle/pg 没有这层,同样的 `$1::jsonb` 行为正常。同一测试文件里两种客户端并存时极易误判成「接口查询有 bug」。
- 对策:postgres.js 里写 jsonb 一律传**对象参数**(`${obj}`,它自动 JSON 序列化为 jsonb),不要 `${JSON.stringify(obj)}::jsonb`;排查此类问题先看 `jsonb_typeof`。

#### P-56 · 跨项目复制带 schema 校验的 doc:引用 remap 失败不能删字段,须置占位符(2026-09-11)
- 症状:「我要改编」复制《雨停之前》后,改编作品 playdata 400:「实体变量归属的实体不在设定集中 / @"江声" 不在设定集中」——实体明明在,却报不存在。
- 根因:remix 拷贝实体卡 doc 时,槽位 `visual.slots[].asset.assetId` 引用 remap 失败用了 `delete slot.asset`(「清空引用」的直觉);而 `EntityCard` schema 里 `slots[].asset.assetId` 是必填,删了 asset 键 → `EntityCard.safeParse(doc)` 失败 → assemblePlayBundle 用 `.filter(p.success)` **静默过滤**该实体 → 后续 validate 报「不在设定集」,离因很远。
- 对策:带 schema 校验的 doc 跨项目复制,引用 remap 失败时**置占位符**(如 `__remix_pending__`)保持 schema 合法,而不是删字段;「删除可选引用」只在 schema 允许 optional 时才能 delete。验证手法:复制后立刻对新项目跑一遍源项目能过的校验(playdata 200/400),不一致即数据拷贝丢了 schema 合法性。

#### P-58 · MENTION_RE 截断集缺全角标点(2026-09-12,ADR-038 落地)
- 症状:向导生成的项目 validateProject 报 `@"航海日志，指腹轻抚封面…" 不在设定集中`——引用 token 把全角逗号后的整句吞了。
- 根因:正则字符类靠手打全角字符,「,」等未真正进集合(手打不可靠)。AI 中文正文大量使用全角标点紧接 @引用。
- 修复:字符集一律 Unicode 转义写死(\uFF0C 等);dsl 37 测补回归(全角逗号/分号/问叹/括号截断)。

#### P-66 · 子路径类型出口、迁移 snapshot 与 pg-boss 停机单位(2026-10-30,ADR-042/W2)
- server 使用 Node10 类型解析，新增 `@actiwave/db/jobs` 除 exports 的 types 外还要补 typesVersions；不能为方便解析擅自更改冻结的模块体系。
- 0019/0020 是已有手写迁移，旧 snapshot 未反映它们。0021 的生成 SQL 曾重复建预算表/枚举与登录锁定列；保留完整新 snapshot，实际 SQL 只包含增量，并以空库和旧基线升级测试守住。
- pg-boss v10 stop.timeout 单位是毫秒，`timeout: 30` 会被内部钳制为 1000ms，不是 30 秒。封装改为 30_000；生成/导出租约、心跳、job 过期与容器停机宽限见 task-protocol.md。

#### P-67 · 原始 Drizzle SQL 参数没有列编码器(2026-10-30)
`tx.execute(sql\`... >= ${date}\`)` 不等价于 `gte(timestampColumn, date)`:postgres-js 可能拿到 Date/Object 后在 Bind 阶段报 string 类型错误。原始 SQL 的时间值显式用 `toISOString()`;直接 postgres 模板写 JSON 时用 `JSON.stringify(value)::jsonb`。金额并发测试必须用真实 Postgres,替身不会暴露此类编码失败。派生 bigint 响应 schema 同样遵循 P-11:导出显式 `z.ZodType<InferSelectModel 别名>` 防止声明变为 Buffer。

#### P-99 · 剧本主题只写预设 id 会落成默认凌波(2026-11-28)
- 现象:未来科技测试作品的剧本写 `"theme": { "version": 1, "source": "preset", "preset": "future" }`,导入发布后外观是凌波,版式套装全是现状。
- 根因:导入走 `normalizeTheme`,它只按字段归一化、缺的字段取默认主题,不会按 `preset` 去查预设补齐;`ornament` 缺失,纹样包与套装都不生效。
- 对策:剧本里写完整主题(导出的剧本本来就是完整的;手写时用 `normalizeTheme(getPreset(id).theme)` 生成)。是否让导入按预设 id 展开,等有外部作者手写剧本的需求再定。

#### P-101 · 改编作品没有首帧:源快照漏了按 provenance 归属的资产(2026-11-28)
- 现象:《上元灯楼·改编》回廊的建筑窗户全空、已达成结局卡显示问号、详情卡是占位图;原作 14 幕首帧都在。
- 根因:发布时源快照只收剧本里按 `assetId` 引用的资产,另外补收清单里的视频。首帧是首帧墙挑出来的图,靠 provenance 的 `shotId` / `beatId` 归到拍上(`latestByBeat` / `chooseFrame`),剧本里没有它的 `assetId`,于是没进快照、也没记下归属;改编只按快照复制,首帧一张没过去。
- 对策:清单里的首帧图(带 `beatId` 的已采纳图片)也收进源快照,provenance 保留 `shotId` / `beatId`,改编时随标识重映射;集成测试 `publication-protocol` 覆盖。之前发布的快照不会自己补上:原作者重新发布,再改编。

#### P-109 · 改编复制来的图组没有 prompt,创作端解析失败、面板停在「生成中」(2026-11-29)
- 现象:在《上元灯楼·改编》的分镜页点「用定场图当首帧」,首帧区一直显示「生成中」,不报错也不结束。原作同样操作正常。
- 根因:发布源快照里图组的 `provenance.items` 只记 `slot` / `ext`,有意不带每个槽位的生成提示词(不把原作者的提示词交给改编者);改编按快照重写成 `{ slot, ext, storageKey }`。资产信息接口(`infoOf`)和任务列表把 `it.prompt` 原样输出成 `undefined`,创作端 `AssetItemSchema` 要求 `prompt: string`,`creatorGetAsset` 解析抛错,轮询拿不到结果,页面把「还没拿到资产信息」当成生成中。
- 对策:服务端输出图组槽位时 `prompt` 缺省为空串(资产信息与任务列表两处),已经改编出来的作品不用迁移;`itemsOf` 的类型标成可选,漏掉的输出点由类型检查拦住。集成测试 `imageset-partial-adopt` 覆盖改编形状。以后快照有意删掉的字段,读它的接口都要按可缺处理。

#### P-115 · 契约在运行时从表定义派生,浏览器与导出 App 的产物带着全部服务端表结构(2026-11-29)
- 现象:只给服务端的表 `c_generation_executions` 加一列(P-114),通用壳的 `check:shell` 指纹就变了。壳前端产物 1,023,461 字节,搜得到全部 35 张表的表名、60 个 `c_` 开头的表名与索引名,以及 drizzle 运行时;网页端每个页面(包括登录页)首屏都加载的客户端块里也有同样的内容。
- 根因有两层。
  - 契约在运行时用 drizzle-zod 从表派生 schema(`createSelectSchema(users)` 等 9 处)。`api` 客户端解析登录等响应要用 `PublicUserSchema`,于是 `users` 表对象、drizzle-orm 的列类和 drizzle-zod 都进了浏览器。
  - 契约从 `@actiwave/db` 包根取枚举值,而包根产物里枚举和全部表定义在同一个模块,`pgTable(...)` 是打包器摇不掉的调用,取一个枚举就带上全部表。只改 import 不够:实测改完枚举来源,产物一个字节没少。
  - 附带:drizzle-zod 把整个 `z` 命名空间当值传(`factory?.zodInstance ?? z`),zod 的 40 多种语言包全部留在产物里。
- 对策:
  - 取自表的列改在构建期派生(ADR-066),ADR-007 的「响应 schema 用 drizzle-zod 从表派生」不变。`packages/api/src/derive/table-views.ts` 用 drizzle-zod 写出各契约要的列,测试把结果印成 `src/contract/table-views.gen.ts`(提交进库),契约只引用生成文件再 extend。
  - 表定义或 `table-views.ts` 变了,`pnpm --filter @actiwave/api test` 失败(生成文件对不上,`PublicUser` 等类型注解也会报错),运行 `pnpm --filter @actiwave/api test -u` 重新生成。
  - 契约运行时只从新出口 `@actiwave/db/enums`(零依赖)取枚举值,表定义只能 `import type`。drizzle-zod 改为 `@actiwave/api` 的开发依赖。
  - 对外视图用白名单(ADR-066):对外用户视图改为 `pick` 只列 8 列,`PublicUser` 改为 `Pick<…>`,服务端出口 `toPublicUser` 本来就是逐字段列出。原来的 `omit` 写法下,给 `users` 加一列会让 `toPublicUser` 的类型检查报「缺字段」,顺手补上就外露了;现在加列什么都不会坏,也不会发出去。`auth-users.e2e` 给用户行多塞一列,断言 `/users/me` 的响应里没有它。
  - 守卫:`check:shell` 与 `shell:stamp` 先扫壳前端产物,搜到任一带下划线的表名(取自 `packages/db/src` 的 `pgTable("…")`)或 drizzle 的表标记就失败。`users`、`roles` 这种单个词不查:网页端的查询键 `["admin","users"]` 就会误报,真有表定义打进来时 drizzle 的表标记一定在。
- 结果:壳产物 1,023,461 → 686,062 字节,表名与 drizzle 标记 0 处(zod 从约 348 KB 降到约 89 KB)。网页端用到 api 客户端的页面首屏 JS(gzip)各少约 86 kB,如登录页 303 → 217 kB、首页 292 → 206 kB、游玩页 355 → 269 kB,客户端块里也不再有表定义。只改服务端的表时壳产物不变,改契约用到的列仍会让派生测试失败、壳的指纹变化。

#### P-131 · `drizzle(client)` 改掉传入连接的 json 解析和序列化(2026-12-17,ADR-079)
- 症状:迁移脚本先用 `migrate(drizzle(client))` 跑 SQL 迁移,再在同一个 `client` 上跑内容迁移:`tx.json(obj)` 写入报 `The "string" argument must be of type string ... Received an instance of Object`;读 jsonb 列拿到的是 JSON 文本字符串,`row.doc.beats` 是 undefined。没有数据的库(测试建库)不报错,有数据才暴露。
- 根因:drizzle-orm 的 postgres-js 驱动在 `drizzle(client)` 时把 `client.options` 里 json(114)、jsonb(3802)和日期类型的解析、序列化换成原样透传(它自己负责编码),直接改的是传进来的那个连接,不是副本。
- 对策:内容迁移一律按文本读写 JSON 列:读 `col::text` 再 `JSON.parse`,写 `${JSON.stringify(v)}::text::jsonb`(参数按 text 推断,不触发 P-46 的二次编码);时间用库里的 `now()`,不传 JS 日期;要读时间列时按 ISO 文本读(`to_char(col at time zone 'UTC', ...)`),拿到的不是 `Date`(第 2A 期迁移首帧时踩到:`row.created_at.getTime` 不是函数)。这样和连接有没有被 drizzle 包过无关。`content-migration.integration.test.ts` 在被 drizzle 包过的连接上跑整套迁移。

#### P-138 · zod 4 的 `.partial()` 给省掉的项填默认值,「只改给出的项」变成「其他项全回默认」(2026-12-19,ADR-086)
- 症状:小秘书后台设置 `PATCH {turnCostLimitMilli: 100}` 之后总开关被关掉、各项限额回到默认值;只有一次改全部项时看起来正常。
- 根因:设置结构每项都带 `.default()`,写入结构用 `Schema.partial()` 派生。zod 4 里可选包着默认值时,缺的键照样解析成默认值(zod 3 是 undefined),合并 `{...现值, ...patch}` 就把没提到的项全覆盖了。类型上看不出来。
- 对策:写入结构从每项的内层类型派生,不带默认值:`schema.unwrap().optional()`(`packages/assistant/src/settings.ts` 的 `AssistantSettingsPatchSchema`),单元测试断言 `parse({})` 是 `{}`。以后带默认值的结构要派生「部分更新」结构时都这样写。

#### P-149 · 周一或 1 号当天改套餐的发放周期，新一期整期不发（2026-12-28）
- 现象：CI 在周一（UTC）必挂一条额度池测试，其他日子都过。真实影响是：后台在周一把某个额度池从按天改成按周，当天已经领过的人，从周二到周日都领不到新的；1 号改成按月同理，整月领不到。
- 根因：套餐池的唯一索引是（人、额度池类型、开始时间），`ensurePlanPools` 用 `onConflictDoNothing` 防并发重复。周一的「当天」和「本周」从同一刻开始，新一份和已到期的那份撞上，被当成重复静默跳过。
- 对策：新一份从上一份到期那一刻算起（上一份在本期内到期时），到期时间不变。测试里把日期写死成周中、周一、1 号各跑一遍，不跟着跑测试的日子变。用「冲突就跳过」防重复时，要确认冲突的真的是同一份。

### 任务队列(pg-boss)

#### P-32 · pg-boss v10:未 createQueue 的队列 send 静默返回 null
- 症状:server `queue.send()` 不抛错、返回 null,job 表 0 行,资产永远 pending;pgboss.queue 表里也查不到该队列。
- 根因:v10 引入显式队列声明(可选 QueuePolicy),send 到未声明的队列**不建队列、不落库、不报错**,只回 null——把 null 当成功是隐形数据丢失。
- 对策:`@actiwave/queue` 的 QueueAdapter 提供 `ensure(spec)`(createQueue 幂等,已存在 catch 掉);server 在 onApplicationBootstrap、agent 在注册 worker 前统一声明全部 JOB_SPECS。判空纪律:send 返回 null 必须当异常处理。

#### P-53 · pg-boss fetch 抢占式消费必须显式 complete,否则过期重投重跑任务(2026-09-10)
- 症状:builder 交产物后任务行已 done,但每次 builder 重启都「领取」同一批旧任务重新 flutter build + 重传 100MB 产物;任务队列页反复闪「flutter 构建中…」。
- 根因:`boss.fetch()` 抢占式取走 job 后进入 active 态,业务侧(`c_export_jobs`)终态≠pg-boss 终态;从不 `boss.complete()` 的 job 到期后被 pg-boss maintenance 判超时,从 active 退回 retry 重投——形成「已完成任务无限重跑」循环。
- 对策(ADR-034 补):入队 `send` 用业务主键当 boss job id(`{ id: row.id }`),交产物端按同一 id `complete`;claim 端见终态/缺行就就地 complete(幂等清历史重投);complete 失败只告警,残留 job 靠重投后 claim 自愈。崩溃恢复语义保留:builder 领取后死掉 → job 过期重投重试。

#### P-64 · pg-boss v10 共用 Drizzle 事务的参数编码(2026-10-30,ADR-042/W0)
- `drizzle(postgresTransactionSql)` 在当前驱动会因事务连接没有 `options.parsers` 报错；不要在 postgres-js 的 begin 回调里直接重新实例化 Drizzle。
- 使用现有 `db.transaction(tx => …)`，让 pg-boss 的 `SendOptions.db.executeSql` 通过 `tx.execute` 执行。适配器在 `apps/server/src/infra/db/queue-transaction.ts`，SQL 值保持参数绑定。
- pg-boss send 传入的 `undefined` 应编码为 SQL NULL；Drizzle 裸 SQL 模板若直接插入 undefined 会丢掉 chunk，生成无参数的 `::int`。对象参数需编码成 JSON(Drizzle 已禁用 postgres-js 默认 JSON serializer)。
- 真实 Postgres 集成回归覆盖：提交前 worker 不可见；回滚业务行与 job 一起消失；提交后一个任务可领取。不能用“send 没抛错”代替此验证。

#### P-114 · 恢复扫描分不清任务丢了还是在排队,给排队中的生成反复补投(2026-11-29)
- 现象:线上批量生成《最后的商队》第一章 179 个素材(图 90、配音 89),`asset.generate` 一共产生 613 条任务,单个素材最多同时挂着 12 条 created。每个素材只有 1 次执行、1 笔扣费,渠道没有被重复调用,不是资损;但排队越久重复越多,P-87 的「队列为空再部署」也没法按 `pgboss.job` 条数判断。
- 根因:恢复扫描只看执行记录:没有租约、`nextDispatchAt` 已过,就推后 30 秒再投一条。它不知道队列里还有没有这次派发的任务,排队超过 30 秒的执行每个周期多一条;图组每个槽位各算一次,三槽位图组每 30 秒多三条。多出的任务被租约和条件领取挡住,只是浪费与噪音。
- 对策:执行记录加 `queue_job_id`,记下当前派发的任务。server 受理与重试统一走 `dispatchGeneration`,入队与记录同事务;视频轮询先把下一条的 id 写进执行记录,再入队。恢复扫描补投前用 `jobState` 查这条任务:还在排队(created/retry),或已被 worker 取走而本执行还没领取(active 且无租约,图组槽位多于并发数时在进程里排着),只续期 `nextDispatchAt`;查不到或已结束才补投,新 id 记到同一资产全部在途执行上,同组其他槽位不再各投一条。执行自己的租约已过期时,active 的那条按崩溃处理,照旧补投。没有记录 id 的旧执行按丢失处理,升级后各补一条。用例见 `generation-protocol.integration.test.ts` 的「恢复扫描不重复投递」。
- 残留:进程被强杀(没走优雅退出)时,任务停在 active,还没领取的执行要等 pg-boss 15 分钟过期后才补投。同组有槽位租约过期(3 分钟)会先触发整个资产的补投,实际只剩「刚取走任务、还没领取任何执行」的极短窗口。优雅退出会把在途任务标成 failed,不受影响。

### 本地开发与工程纪律

#### P-07 · 后台起的 dev 服务留孤儿进程占端口
- 症状:端口被占,EADDRINUSE。
- 根因:watch 管理器的子进程杀不干净(尤其父进程被 kill -9)。
- 对策:`run.sh stop` 先收集整棵进程树再停(TERM,5 秒后 KILL),并扫描「父进程是 launchd、工作目录在 `code/` 内」的孤儿,最后按端口兜底(2026-11-25 起;此前只杀父进程和端口,turbo 与 tsup watch 会整棵留下,一次实测 53 个、约 5.8GB)。手动排查:`ps -Ao pid,ppid,command | awk '$2==1'`。

#### P-08 · Next dev 长跑后整站不水合
- 症状:页面纯 SSR 壳,连 dev tools 按钮都没有;常出现在连续改多个文件 + 有孤儿进程时。
- 根因:dev server 水合状态损坏(非代码问题)。
- 对策:`run.sh --action=restart` 即愈;排查先 reload 对比其他页面,别急着改代码。

#### P-09 · 管道掩蔽退出码
- 症状:`pnpm build | tail -2` 失败时链式命令照样继续(曾因此推出坏提交)。
- 对策:验证一律 `pnpm xxx >/dev/null 2>&1; echo $?`。

#### P-23 · dev 孤儿进程多写者竞争,坏 emit 的真凶
- 症状:dist 里参数装饰器(__param)与 design:paramtypes 整体缺失、装饰器 emit 半截;重启/重建后时好时坏;api tsup watch 报 rollup nullish 错。
- 根因:run.sh start 失败路径会 do_stop,但极端时序下 `node scripts/dev.mjs`(tsc watch + node watch)与 tsup watch 孤儿残留;多个 watch 同时写同一 dist 目录,产物互相覆盖/截断。ps 里同刻可见 5 个 dev.mjs。
- 对策:排障先 `ps aux | grep dev.mjs`(连同 tsup),`pkill -9 -f "scripts/dev.mjs"` 清场;然后 rm -rf 全部 dist + .next + .turbo 冷构建(顺序:stop → kill → clean → build → start,勿链式一锅端);验证产物含 `__param`(Nest 参数装饰器)再起栈。run.sh 的 stop 现在会按进程树停,并清理工作目录在 `code/` 内的孤儿(见 P-07);手工 `node`/`next dev` 起在其他端口的进程不在 APP_PORTS 内,仍要看进程表。

#### P-24 · dev 栈运行中执行 next build,覆盖 .next 导致页面样式全丢
- 症状:本地 dev 栈(:3002)运行期间跑 `next build`,之后浏览器访问页面 CSS 全部失效(裸 HTML/黑屏),HMR 也不会自愈;服务端 SSR 输出正常,纯前端资源坏。
- 根因:`next dev` 与 `next build` 共写 `apps/web/.next`;build 重写产物后,dev server 的 chunk 清单与磁盘不一致,样式/脚本 404。
- 对策:验证生产构建别在 dev 栈运行时直接 build——用 docker 栈(`./scripts/run.sh --location=docker`,独立端口互不干扰)或先 `--action=stop`;误踩后 `./scripts/run.sh --action=restart` 即恢复。

#### P-31 · dev server 运行中跑 next build 会互踩 .next(白屏/CSS 404/刷新即 500)
- 症状一:页面突然全黑/卡「加载中…」,浏览器报 CSS 404(`/_next/static/css/app/layout.css` 404),performance 里**全部** `_next/static` 资源 404。
- 症状二:vendor-chunks 报 `Cannot find module './vendor-chunks/...'`。
- 症状三:一刷新页面 SSR 直接 500,响应里 `err.message: Cannot find module './935.js'`(webpack-runtime 引用的 chunk 丢失)。
- **真根因(2026-09-07 二次复盘确认)**:`next build`(全仓 `pnpm build` 含 web)与运行中的 `next dev` 写**同一个 `.next/`**——生产构建把 dev server 正引用的开发态 chunk 清掉/覆盖。两次「页面突然挂」都发生在验证阶段跑完 `pnpm build` 之后,时间点完全吻合;早先归因「缓存偶发损坏」是误判。
- 对策:①**dev 栈跑着时不要跑含 web 的全仓 build**(验证 dsl/api/server 包就 `pnpm --filter` 按需;要全仓 build 先停 web dev);②中了就 kill web 进程 + `rm -rf apps/web/.next` + 重启即恢复。判断依据:chunk/CSS 404 或 500 带模块丢失 = 环境坏,不是代码错——先想"刚才是不是跑过 build",别去改代码。备选工程隔离:build 走独立 distDir(条件 env),涉及部署路径暂不做。
- 根治(2026-11-27):反过来让**开发服务**走独立目录——`next.config.ts` 在 `PHASE_DEVELOPMENT_SERVER` 阶段用 `distDir: ".next-dev"`,构建与部署仍用 `.next`,部署路径不变。开发栈开着也可以跑全仓 `pnpm build`。这次又踩了一回:页面不水合,登录表单退化成 GET,密码进了网址(P-96)。

#### P-41 · turbo run dev 的并发上限:workspace 任务数超配直接全挂
- 症状:新增 runtime-react 等 dev watch 任务后 `pnpm dev` 退出码 1,提示 "13 persistent tasks but concurrency of 10"。
- 对策:根 package.json dev 脚本带 `--concurrency=16`(turbo.json 顶层不收 concurrency 字段,会 schema 报错);新增带 dev 脚本的包后若起不来先看任务数。

#### P-65 · 集成测试不得重建固定库(2026-10-30,ADR-042/W0)
- server 默认 `test`/`test:unit` 是无数据库单测；`test:integration` 必须显式提供本机 `/postgres` 管理连接。
- globalSetup 只创建 `actiwave_test_<随机 UUID>`，迁移到随机库并隔离存储；teardown 只删除本次创建的库。禁止恢复旧的固定 `actiwave_test` DROP/CREATE 或业务库 fallback。

#### P-85 · `getByRole("alert")` 先命中 Next.js 路由播报节点(2026-11-23)
- 现象:e2e 等待错误提示出现后截图,截到的却是还没出错的画面。
- 根因:Next.js 在页面里常驻 `next-route-announcer`,其内部节点 `role="alert"`,`getByRole("alert").first()` 立刻匹配到它。
- 对策:等待业务错误时用业务类名或带文字的定位(如 `.style-ai-error`、`getByRole("alert", { name: /…/ })`)。

#### P-106 · 推送前没跑 `pnpm check:colors`,裸色值到 CI 才被拦下(2026-11-28)
- 现象:播放器皮肤第二期第三批(ADR-063 C7～C9)本地跑过单测、集成测试、web 构建和截图矩阵，推送后 CI 仍在 `pnpm check:colors` 失败:C8 待机预览和 C9 画卷预览在 `apps/web/styles/management.css` 各写了一处 `background: #000`。CI 遇到第一个失败就停，后面的 `check:shell`、`test:unit`、`test:integration` 都被跳过，只能补一个修复提交再等一轮 CI,发布因此推迟。
- 根因:`check:colors`(禁止裸色值,ADR-053)和 `check:shell`(通用壳盖章指纹,见 P-94)是 CI 里单独的步骤，不包含在 `pnpm build`、`typecheck`、`test` 里。next build 不检查色值；截图矩阵也比不出差别，因为 `#000` 与应改用的 `--media-bg` 取值相同。
- 对策:推送前按 `.github/workflows/ci.yml` 的顺序跑一遍:`pnpm build`、`pnpm typecheck`、`pnpm check:colors`、`pnpm check:shell`、`pnpm test:unit`、`pnpm test:integration`,退出码按 P-09 的方式看。两项检查各只要几秒。写颜色前先在 `apps/web/styles/tokens.css` 找语义变量(图片、视频预览的底色用 `--media-bg`),没有合适的再新增，规则见 [设计系统](../design/design-system.md)。

#### P-139 · 本地 `next dev` 的 `/api` 转发把 SSE 压缩后攒着,事件整轮结束才一起到(2026-12-19,ADR-086)
- 现象:本地开发时小秘书面板一直显示「正在看」,读取进度和正文都不动,一轮结束后一次刷出来。直连 server(:3001)或用 curl 经 :3002 看事件流都是逐条到的。
- 根因:浏览器请求带 `accept-encoding: gzip`,`next dev` 的转发给 `text/event-stream` 响应加了 `Content-Encoding: gzip`,压缩流攒够一块才往外写。curl 默认不要压缩,所以复现不出来。生产经 nginx(`/api/` 已关 `proxy_buffering`,不压缩 SSE)不受影响。
- 对策:`GenerationStream` 打开事件流时设 `cache-control: no-cache, no-transform`(压缩中间件见到 `no-transform` 不压缩)和 `x-accel-buffering: no`(nginx 不缓冲)。以后新加的流式接口都经 `GenerationStream`,或带上这两个头。排查流式问题时用浏览器或带 `-H 'accept-encoding: gzip'` 的 curl,看响应头里有没有 `Content-Encoding`。

### Docker、部署与生产运维

#### P-12 · `.dockerignore` 必须排除 `**/.env`
否则 apps/server/.env(密钥)会被 COPY 进镜像。

#### P-13 · server 生产镜像新增 workspace 依赖时,运行层要补 COPY
- 根因:dockerignore 排除了所有 dist,运行层自己不构建。
- 对策:Dockerfile 运行层为每个依赖包加 `COPY --from=build /repo/packages/<pkg>/dist/`(现例:dsl/db/api 三行;漏拷 @qianmu/api 曾致线上 MODULE_NOT_FOUND)。

#### P-14 · pnpm workspace 下 next standalone 的 server.js 在 `.next/standalone/apps/web/server.js`
- 对策:web 运行层 WORKDIR 用 `/app/apps/web`。

#### P-15 · pnpm 10 `deploy` 命令要求 inject-workspace-packages
会破坏本地 symlink 开发体验。对策:运行阶段「上下文源码 + 从 build 阶段拷 dist + `pnpm install --prod --filter`」。

#### P-16 · nginx 配置必须自管 443 ssl 块
- 症状:deploy 用纯 HTTP 配置覆盖 certbot 生成的 443 块后,HTTPS 断(curl 证书错)。
- 对策:仓库内的 nginx conf 自带 ssl 块(证书路径固定 /etc/letsencrypt/live/<域名>/,certbot renew 只换文件 + reload,不重写配置)。

#### P-17 · 服务器拉不到 Docker Hub
> 状态:历史:只适用于已弃用的阿里云 ECS。
- 对策:阿里云 ECS 上用镜像加速(/etc/docker/daemon.json 配 daocloud/1ms.run);get.docker.com 被墙,装 docker 用阿里云内网 apt 源。

#### P-22 · Rocky/RHEL 部署 nginx 反代的三件套
- 症状:① nginx 起了但反代全 502;② `nginx -t` 报 unknown directive "http2";③ 服务器本机 curl 通、公网 80/443 不通。
- 根因(Rocky 9 实测):① SELinux enforcing 默认禁止 httpd 发起对外网络连接(含 127.0.0.1 反代);② Rocky 9 源内 nginx 为 1.20,独立的 `http2 on;` 指令是 1.25+ 语法;③ firewalld 默认只放 ssh/dhcpv6-client。
- 对策:`setsebool -P httpd_can_network_connect on`;http2 用 `listen 443 ssl http2;` 参数形式;`firewall-cmd --permanent --add-service=http --add-service=https && firewall-cmd --reload`。

#### P-35 · 服务器 .env 漂移让新增必需键部署失败;管道 tail 吞退出码误判成功
- 症状:deploy.sh 第 3 步报 `error while interpolating services.xxx.environment.APP_SECRET: required variable APP_SECRET is missing`;且脚本经管道 `| tail` 调用时整体退出码是 tail 的 0,**失败被误报为成功**。
- 根因:服务器 .env 是老版脚本一次性引导生成的,后续 compose/schema 新增的必需键(APP_SECRET 等)不会自动补进存量 .env;`set -euo pipefail` 只保护脚本内部,防不住外层管道。
- 对策:①给 compose/schema 加必需键时,同步在 deploy.sh 的 .env 引导段加「存量 .env 补键」逻辑(test -n 判空追加,随机值用 openssl);②部署后必须校验业务探针(如 /api/health 的 ok 字段),不能只看命令退出码;③本地验证部署结果时不要用管道 tail 包脚本。

#### P-48 · 生产磁盘被 docker 镜像堆积打满 → postgres PANIC 重启循环(全站 502)
- 症状:部署后全站 502;`docker ps` 见 postgres unhealthy + server/agent Restarting 循环;postgres 日志 `PANIC: could not write to file "pg_logical/replorigin_checkpoint.tmp": No space left on device`。df 看 `/var/lib/docker` 仅 716M 极具迷惑性——`docker system df` 才见真相:190 个镜像 81.5GB(每次 deploy build 的旧镜像全量留存,89% 可回收)。
- 根因:deploy.sh 每次构建三层镜像(server/web/agent)但从不清理旧 tag;8 个月十几次部署累积打满 97G 盘。postgres 先炸(写 checkpoint 需要临时空间),server 连 DB 57P03 跟着循环。
- 对策:`docker image prune -a -f`(只影响未使用镜像,活跃容器无感)回收 76GB;deploy.sh 后续加清理步骤;磁盘水位纳入部署后检查(df 用量 >80% 告警)。
- **2026-09-16 二次发生并已固化**:ADR-041 部署数日后磁盘又到 94%(180 镜像 72.9GB)——清理步骤落地前 prune 只靠人工。现已固化进 deploy.sh(4.7 步:每次部署 `image prune -a -f` + `container prune -f` + df 水位 >80% 告警),镜像回滚能力放弃(回滚走 git 重建)。
- 同场连带坑:compose healthcheck 命令里的 `$client` 被 compose 当**变量插值**替换成空串(`).$client;`→`).;`,SyntaxError 永远 unhealthy;部署日志里 `The "client" variable is not set` 警告即此)。compose 文件里字面 `$` 一律写 `$$`。

#### P-68 · 备份协调器的写挂载与快照生命周期(2026-10-30)
Compose服务定义的/backups:ro不能假定由run -v同目标覆盖为可写；本机实际测试仍是只读。生产协调器单独挂/backup-work写目录，server的监控卷保持只读。pg_export_snapshot必须保持原Repeatable Read事务存活直到pg_dump及对应文件清单捕获完成，不能先提交再传快照ID。备份串行锁使用reserve保留连接，GC租约用另一个连接续期，防止连接池切换或空闲回收使锁提前失效。

#### P-69 · Node 服务在容器里当 1 号进程,Nest 优雅停机后退不出
- 现象:部署时 server 容器要等满 `stop_grace_period`(60 秒)才被 SIGKILL(退出码 137),期间 API 不可用。
- 根因:Nest `enableShutdownHooks()` 收到 SIGTERM 后先 `app.close()`,再移除自己的处理函数并给自己补发同一信号来退出;1 号进程没有处理函数时内核忽略 SIGTERM,补发无效,进程挂到被强杀。本机直接 `node dist/main.js` 不是 1 号进程,复现不出来。
- 对策:compose 里 server/agent/web 都设 `init: true`(tini 当 1 号进程转发信号)。验证:`docker run --init` 下 `docker stop` 立即退出(143),不加则 137。

#### P-70 · 服务器缺 buildx 时 compose 退回经典构建器
- 现象:构建日志里镜像标签 `com.docker.compose.image.builder=classic`;Dockerfile 里的 `RUN --mount=type=cache` 不可用;多阶段构建的 build 阶段是无标签镜像,部署末尾 `docker image prune -f` 会把它当悬空镜像删掉,下次全量重建。
- 对策:Rocky 上 `dnf install docker-buildx-plugin`(docker-ce 源),compose 自动改用 BuildKit。新服务器初始化时一并安装。
- 附:`scripts/*.sh` 在 git 里没有执行权限时,`git archive` 出来的发布目录无法 `./scripts/deploy.sh`,已在 2026-11-18 补上可执行位。

#### P-71 · Actions 的 run 步骤里直接 buildx 用 gha 缓存会静默失效
- 现象:Deploy 工作流每次都从头构建;仓库 Actions 缓存列表里没有任何 BuildKit 条目;构建日志也不报错。
- 根因:`type=gha` 需要 Actions 缓存服务的运行时令牌,普通 `run` 步骤的环境里没有;`docker/build-push-action` 会自动注入。
- 对策:镜像构建用 `docker/build-push-action`(或先用 `crazy-max/ghaction-github-runtime` 导出令牌)。核对方法:`gh api repos/<owner>/<repo>/actions/caches` 应能看到 buildkit 条目。

#### P-72 · 经 sudo 执行的脚本找不到 docker
- 现象:CI 部署在服务器端报 `docker: command not found`(退出码 127)。
- 根因:测试服务器的 docker 装在 `/usr/local/bin`,而 sudo 的 `secure_path` 只有 `/sbin:/bin:/usr/sbin:/usr/bin`。另:`docker compose run` 不接受 `--no-build`(只有 `up` 有)。
- 对策:`scripts/deploy-images.sh` 开头显式设置 PATH。

#### P-86 · `gh run watch` 提前非零退出不代表运行失败(2026-11-23)
- 现象:后台 `gh run watch <id> --exit-status` 返回 1,但 `gh run view` 显示 Deploy 仍在构建,随后成功。
- 根因:长时间的 watch 会因网络或令牌刷新中断,退出码与运行结论无关。
- 对策:等待 CI / Deploy 时以 `gh run view <id> --json status,conclusion` 轮询到 `completed` 为准,结论看 `conclusion`。

#### P-87 · 生成进行中部署会打断在途调用(2026-11-24)
- 现象:部署后一组人物图组整组 failed,错误为「进程中断后无法确认渠道是否受理,请核对结果和费用,不会自动重提」,用量页多出一笔待核对费用。
- 根因:Deploy 重启 agent 容器,正在调用渠道的任务无法确认渠道是否已受理、是否计费;预算协议按设计不自动重提、不自动退款(见 `protocols/budget.md`)。
- 对策:部署前看任务队列与用量页,等生成任务跑完再部署;已被打断的任务重新发起,待核对费用按渠道账单在 `/admin/llm/usage` 入账。判断跑完看在途执行记录(`operations/troubleshooting.md` 的生成查询),不要数 `pgboss.job`:P-114 修复前积下的重复任务会在队列里多挂一阵,资产已完成的被取到时直接跳过。

#### P-134 · `stat` 的 `%Hd` / `%Ld` 在生产服务器上不认(2026-12-18,ADR-079)
- 症状:上线演练(生产服务器上的隔离栈)里,`actiwave-launch status` 每次打出 6 行 `printf: ?d: invalid number`,不管有没有部署或切换在跑,都说「锁:没有部署或切换在进行」。
- 根因:`scripts/launch/common.sh` 的 `lock_held` 和 `status.sh` 的 `held` 用 `stat -L -c '%Hd %Ld %i'` 取锁文件的主次设备号,再去 /proc/locks 里找「主:次:inode」。`%Hd` / `%Ld` 是 coreutils 9 才有的格式;Rocky 9 的 coreutils 是 8.32,原样输出 `?d`,拼出来的设备号是 `00:00`,永远对不上。开发机和 CI 是 coreutils 9,测试一直是绿的。后果:部署前检查的「上一次切换还在跑」拦不住;切换进行中查状态会连业务库(本来应当只报记录里的阶段)。真正拿锁的 `flock -n` 不受影响。
- 对策:设备号从 `%d`(st_dev 十进制)按 glibc 的 `major()` / `minor()` 拆:`maj=((dev>>8)&0xfff)|((dev>>32)&~0xfff)`,`min=(dev&0xff)|((dev>>12)&~0xff)`,在服务器上核对过和 /proc/locks 一致。读不出来时按「占着」处理:部署前检查拒绝,查状态不连数据库。`launch-locks.test.ts` 用真的 flock 和 /proc/locks 测,stat 换成 8.32 的样子。写给生产服务器跑的脚本,用到 GNU 工具较新的选项前先在 Rocky 9 上试。

#### P-135 · 跟日志的 `tail | head` 在 pipefail 下让切换的前台提前退出(2026-12-18,ADR-079)
- 症状:CI 的 `launch-switch.integration.test.ts`「迁移提交之后新 server 没通过健康检查」偶发失败:部署命令非零退出,输出停在「内容迁移已提交(未开放)」,最后一行 `tail: Broken pipe`,没有「已自动换回」。切换任务本身照常跑完。
- 根因:`switch.sh` 交给系统任务之后,前台每 2 秒量一次日志长度,用 `tail -c +(已打印+1) 日志 | head -c (新增长度)` 打印新增部分。量完长度到 tail 读文件之间日志又长了,head 读够就关管道,tail 写不进去报错(部署命令忽略 SIGPIPE,子进程拿到的是 EPIPE);`set -euo pipefail` 下这条管道失败,前台直接退出。生产上表现为 Deploy 作业失败,而切换其实在后台跑完了。
- 对策:先 `head -c 量好的长度 日志` 再 `tail -c +(已打印+1)`,tail 读完 head 的全部输出才结束,不会提前关管道。跟一个还在写的文件时,别让读得少的一端放在管道后面。

### Web UI 与 React Flow

#### P-19 · `.admin-content` 是表单卡片容器,不能当通用页面容器
- 症状:把返回链接、标题栏、提示、表格等多块内容塞进 `.admin-content` 后,整页被横着排成一行(规则管理页最初的错乱)。
- 根因:`.admin-content` 为「单个居中表单卡片」设计——flex 默认 `flex-direction: row` + `justify-content: center`,多个块级子元素会并排横排。
- 对策:列表页一律用 `<ListView>` 模板(标题栏/banner/表格/页标齐全);`.admin-content` 只包单个 `.form-card`(globals.css 有守卫注释)。

#### P-25 · 自定义边组件里 markerEnd 是 string,改箭头颜色必须在 edges 层注入
- 症状:想给悬停/拖拽中的自定义边换箭头颜色,在组件里 `{...props.markerEnd, color}`——dev 一切正常,`next build` 类型检查炸:TS2698 Spread types may only be created from object types。
- 根因:React Flow v12 的 `EdgeProps.markerEnd?: string`——引擎把 edge 交给自定义组件前,已把 EdgeMarker 对象解析成 `<defs>` marker + `url(#…)` 引用字符串;组件内拿不到对象,`typeof === "object"` 把 `string` 窄化成 never。dev 模式(swc)不跑类型检查所以本地不报。
- 对策:边的高亮(线色/粗细/箭头)统一在 edges 数据层注入 style 与 markerEnd 对象(引擎层解析有效),组件只通过 data 回调上报悬停等状态(apps/web graph/page.tsx GuardEdge)。

#### P-26 · React Flow viewport transform 是 translate+scale,不是 matrix
- 症状:手写 screenToCanvas 用 `/matrix\(...\)/` 解析 `.react-flow__viewport` 的内联 transform,match 永远失败;若静默回退 identity,反算出的"画布坐标"实为视口坐标原样(数百像素),拖拽锚点与鼠标完全对不上、看似"卡死在一条边"。
- 根因:React Flow 输出 `translate(Xpx, Ypx) scale(z)`,与 CSS matrix 语法无关;且 translate 相对容器原点,clientX/Y 是视口坐标,还要补容器 getBoundingClientRect 偏移。
- 对策:解析 `/translate\((-?[\d.]+)px,\s*(-?[\d.]+)px\)(?:\s*scale\((-?[\d.]+)\))?/`,x=(clientX-box.left-tx)/zoom;任何"静默回退默认值"的解析失败都是隐患,宁可抛错。

#### P-27 · View Transitions:组框跳新尺寸时快照被拉伸(悬浮球"先变大再变小")
球数不同的页面,命名容器(canvas-stack-nav)新旧快照宽度不同。组动画已 `animation: none` 后组框直接跳到新尺寸,但 UA 默认让快照拉伸填满组框 → 旧快照(窄)被拉宽显示,视觉上"先变大再淡出"。修:`::view-transition-old/new(name)` 上 `width/height: auto; left/top: 0`,快照按捕获时固有尺寸渲染钉左上,前 N 球位置重合,纯交叉淡化。与 P-26 同属 view transitions 快照机制坑。

#### P-37 · 内嵌 webview 不支持 window.prompt/confirm:确认类交互一律用应用内 Modal
- 症状:ZCode IAB(Chromium 内嵌)里 `window.prompt()` 直接抛 "prompt() is not supported" Runtime Error;原生 confirm 同理。普通 Chrome 正常,极易漏测。
- 对策:新交互用 `components/modal.tsx`(可携带预览图/富文案);存量页面的 window.confirm 在真实 Chrome 可用,暂不强制迁移,但**新代码不要再新增原生对话框依赖**。另:IAB 测试上传可用 DataTransfer 注入 input.files + dispatchEvent('change') 触发真实 React onChange,原生 file chooser 不可用。

#### P-39 · React Query 未就绪时派生数组必须 useMemo,否则下游 setState effect 无限循环
- 症状:画布页 "Maximum update depth exceeded"。`const lines = data?.storylines ?? []` 在 query loading 期间每次渲染都产生新数组引用,下游 `useEffect(..., [draft, usage, lines])` 里 setNodes(总是新数组)→重渲染→effect 再跑,死循环。
- 对策:一切会进 effect deps 的 query 派生值包 useMemo(依赖 query data 本身);`?? []` 的兜底字面量是惯犯。写 effect 时对非 state/query-data 的 deps 引用稳定性保持怀疑。
- 补充(2026-12-01,P-118):分镜页当时漏改,作品查询晚于分镜返回时整页白屏;兜底空值的写法与 UI 用例的规矩见 P-118。

#### P-40 · 实体变量落地后,画布节点/边 key 必须用 `${entity}.${key}` 复合锚
- 症状:变量子卡 React key 冲突("two children with the same key, var:trust->vars")直接客户端崩溃——两个实体变量同 key(gu.trust/shen.trust)时裸 key 不再唯一。
- 对策:凡把变量当 map key/React key/编辑锚用的地方(画布 buildNodes、projectCanvasLayout/Edges、编辑态 findIndex),一律 `${v.entity ?? ""}.${v.key}`;server 侧同构键是 dsl 的 varKeyOf(带 $global. 前缀),两端语义一致但字面不同,别混用。

#### P-54 · 带 hover transform 的卡片内不能直接渲染 fixed 弹层,须 portal 到 body(2026-09-10)
- 症状:消费端卡片「下载 App」弹层被钉死在卡片盒内(遮罩只有卡片大小、弹层溢出错位),且行为随鼠标是否悬停变化。
- 根因:`.work-card:hover { transform: translateY(-3px) }`——任何祖先的 transform(哪怕是 hover 才出现)都会成为 `position: fixed` 后代的 containing block,fixed 退化成相对该祖先定位;点按钮时指针必然悬停在卡片上,transform 必然生效。
- 对策:组件内弹层用 `createPortal(<overlay/>, document.body)` 挂到 body;今后任何「卡片 hover 有 transform + 卡内有 Modal/浮层」的组合都走 portal。

#### P-55 · 给兄弟覆盖层新增 z-index 时必须审计既有无 z-index 的定位层(2026-09-10)
- 症状:线上试玩《雨停之前》(全部拍有视频),底部旁白/对话文字框"消失";无视频的作品(雾都疑云/长夜烬明)正常——只影响有拍级视频的播放。
- 根因:视频双缓冲槽上线时带内联 `zIndex: 2/1`(player.tsx),而底部文本框 `styles.textbox` 一直没有 z-index(auto≈0);同为 absolute 兄弟节点,视频层全屏(objectFit cover)盖住文本框。此前无视频时背景图也无 z-index,按 DOM 顺序文字在上层,问题被掩盖——**新增 z-index 改变的是整个 stacking context 的相对次序,不只新旧元素之间**。
- 对策:textbox/brand 补 `zIndex: 5`(低于 HUD 5/选择卡 6 同层约定);今后任何定位层引入或抬高 z-index,先枚举同容器内全部 absolute/fixed 兄弟的 z 值再落笔。取证手法:数据端 curl bundle 确认字段在 → DOM `elementFromPoint(文字中心)` 看最顶层元素是谁,一击定位。

#### P-57 · 批量 sed 色值替换:token 定义行被自命中成自引用循环(2026-09-11,ADR-037 落地)
- 现象:全站 hex→`var(--*)` 批量替换后,渐变标题/主按钮整块消失,正文文字变黑(深色底上近乎不可见),且无报错。
- 根因:sed 全文替换把 `:root` 里的定义行也替了——`--ink: #e8ecf1` 变成 `--ink: var(--ink)`。CSS 自定义属性自引用构成循环,computed 时按 **guaranteed-invalid** 处理 → 属性=unset,连带 `--grad-brand` 等引用它的表达式一起失效。共 5 个变量中招(wave-bright/ink/success/danger/warning)。
- 规避:批量替换前先把 `:root` 定义块摘出来(或替换后 `grep -E '(--[\w-]+):\s*var\(\s*\1\s*\)'` 扫自引用);更稳的做法是 sed 只跑定义块之外的行(tail -n +N)。
- 取证法:computed style 里变量解析失败时 background/color 静默回退——见到「该有颜色的地方整块消失」优先怀疑 token 循环,而不是 background-clip 兼容性。

#### P-63 · 自定义弹层内联渲染在 `<label>` 内:点击冒泡触发 label 转发,造成「选完又弹开」(2026-09-16,统一 Select 组件)
- 症状:register 表单(`<label>性别 <Select/></label>`)里点选项,值更新但菜单不关;事件插桩可见同一毫秒两条 trusted click——先落选项 li,再直接落触发钮(button)。账号页同结构却「偶尔」正常,纯时序race,极易误判。
- 根因:自定义下拉菜单若**内联渲染**(未走 createPortal),选项在 DOM 上是 label 的后代;原生 click 冒泡穿过 `<label>` 时,浏览器执行 label 激活行为——向 label 关联控件(label 内第一个 labelable 元素=触发钮)转发一次点击,把刚被 commit 关掉的菜单又打开。
- 对策:弹层一律 `createPortal(…, document.body)`(components/select.tsx)。除本坑外同时解决 overflow:auto 面板裁剪;定位用触发钮 rect + fixed,scroll/resize 捕获监听重排。判别手段:`e.isTrusted` 同为 true 的成对 click + 第二条的目标是 label 关联控件,即可断定 label 转发而非代码双绑。

#### P-76 · 侧边面板里的 fixed 浮层只占面板宽度(2026-11-22)
- 现象:角色卡面板里点「换图」,选图浮层偏到右侧,4 列网格的右边一列被截掉;浮层还被面板盖住。
- 根因:侧边面板滑入动画留下 `transform`,它让后代的 `position: fixed` 以面板为参照,遮罩只有面板约 480 像素宽;浮层的 z-index 也低于面板。
- 对策:浮层一律经 `components/overlay.tsx` 的 `Overlay` 挂到 body(Modal 已如此),层级与 `.app-modal-mask` 同为 110;网格列用 `minmax(0, 1fr)`,防止不换行的文件名撑宽列。

#### P-77 · 拖放目标在 dragover 时读不到数据;常驻工具栏被侧边面板设为不可交互(2026-11-22)
- 现象:资产栏的图片拖到只收视频的拍上也显示可放;侧边面板打开后资产栏点不动、拖不出。
- 根因:HTML5 拖放出于安全只在 drop 时开放 `getData`,dragover 只能读 `dataTransfer.types`;`Overlay` 打开时把 `.site-frame` 整体设为 `inert`,放在页面框架里的工具栏随之失效。
- 对策:拖拽类型名里带种类(`application/x-actiwave-asset-image|video`,`lib/asset-drag.ts`),目标在 dragover 按类型决定是否 `preventDefault`;需要与侧边面板并用的常驻工具(资产栏)用 `createPortal` 挂到 body,不进 Overlay 栈,层级介于侧边面板(101)与确认框(110)之间(ADR-051)。

#### P-78 · 断点只看宽度,手机横屏落进桌面布局;跨设备共用的开关在手机上盖满屏(2026-11-22)
- 现象:812×375 的手机横屏显示 210px 侧栏、72px 顶栏和页脚,分镜工作台可编辑区只剩约 150px 高;桌面上打开过资产栏后,手机进入分支图时资产栏占掉大半屏。
- 根因:`max-width` 断点把宽 812 的横屏当成桌面;资产栏开关存在 localStorage 的同一个键里,换设备照样恢复为打开。
- 对策:形态按宽 × 高判定(ADR-052,`lib/form-factor.ts` 与 `styles/form-factors.css` 同条件);界面开关按档位分键记忆,手机档不记、每次默认收起。

#### P-79 · iOS Safari 输入框字号小于 16px 时聚焦整页放大(2026-11-22)
- 现象:手机上点进 13–14px 的输入框,页面自动放大,离开输入框后不还原,需要手动缩回。
- 根因:iOS Safari 对字号小于 16px 的可编辑控件在聚焦时自动缩放视口。
- 对策:`pointer: coarse` 下 input / textarea / select 统一 16px(`styles/form-factors.css`,用 `!important` 压过各页面样式);不要用 `maximum-scale=1` 禁止缩放,会损害可访问性。

#### P-80 · iOS Safari 长按不派发 contextmenu(2026-11-22)
- 现象:设定集、作品结构、剧情分支画布的添加 / 编辑入口挂在右键菜单上;Android 长按能弹出,iPhone 长按没有任何反应。
- 根因:Android Chrome 会把长按转成 `contextmenu` 事件,iOS Safari 不会;HTML5 拖拽在两边的触屏上都不触发。
- 对策:`lib/long-press.ts` 在创作端壳层统一监听触屏按住 500ms 不动,向按下的元素派发一次 `contextmenu`,复用页面已有的右键处理;Android 系统那一次随后被吞掉,避免弹两次。输入框内不拦截,保留系统选字。拖拽场景改用点选放置(ADR-051 补充)。

#### P-81 · 残留的 `overscroll-behavior: contain` 截住竖划:「第一下能划,之后划不动」(2026-11-23)
- 现象:折叠屏外屏 / 手机竖屏上,作品列表、创作端各列表页、后台列表页第一下从标题区起手能滚,卡片区占满屏后再怎么划都不动;分镜工作台从拍条起手、折叠屏展开态的设定集角色栏起手也划不动。
- 根因:桌面布局里 `.list-scroll`、`.shot-beat-list`、`.entity-roster` 是各自独立滚动的面板,带 `overscroll-behavior: contain` 防止滚到头带动整页。小屏(ADR-052)改成「整页一层滚动」后,它们变成只横向滚(`overflow-y: hidden`)或内容放得下、由外层接管纵向滚动,但 contain 还在:从它们上面起手的竖划自己滚不动,又不许链式传给外层,手势被吞。第一下之所以能划,是起手点恰好在标题区。
- 对策:在这些档位给对应元素写 `overscroll-behavior-y: auto`(横向 contain 保留);真正独立滚动的面板(手机横屏三栏)保持 contain。判别:一个带 contain 的滚动容器自己纵向滚不动、祖先却能纵向滚,就是陷阱;`e2e/ui-acceptance.pw.ts` 的 P-81 用例在四种小屏视口上扫描这一条件,并用 CDP `Input.dispatchTouchEvent` 逐步发 touchStart / touchMove / touchEnd 做真实连续竖划(`touchDrag`)。Playwright 的 `dispatchEvent` 或滚轮模拟不走合成器的触屏滚动链,测不出这个坑;原先用的 `Input.synthesizeScrollGesture`(touch)在无头 Chromium 158 上连普通长页面都划不动,用例因此一直报失败,2026-12-14 换掉(人为加回 contain 时新写法照样划不动、能抓到陷阱)。

#### P-82 · 全局 `label` 规则是纵向 flex:复选框行竖排居中(2026-11-23)
- 现象:样式面板里的「参考封面与场景图」等复选框,框在上、文字在下,整行居中;「微调」里的「长轨道加回纹装饰」同样如此。
- 根因:全局样式给 `label` 写了 `display: flex; flex-direction: column`(表单字段的默认排法);组件类只写了 `display: flex; align-items: center`,没覆盖方向,于是 `align-items: center` 在纵向上把两者水平居中。
- 对策:复选框、单选框所在的 label 显式写 `flex-direction: row`(如 `.style-check-field`)。新写带 label 的行内控件时先看计算样式里的 `flex-direction`。
- 2026-11-28 又修了两处:视频 Prompt 弹窗的 `.vp-label`(标题与「复制」)、`.vp-ref-row`(「人物参考」下拉、视频方式「首帧 I2V / 主体参考 S2V」单选)。

#### P-102 · 全局 `button.ghost` 会作用到 `graph-btn ghost`(2026-11-28)
- 现象:「图鉴名称」弹窗底部「全部恢复默认」(`graph-btn ghost`)占满一行,旁边的「保存」被挤成一个字一行。
- 根因:`controls.css` 的全局 `button.ghost`(给登录、账号页的整宽次要按钮用)写了 `width: 100%; margin-top: 16px`;`.graph-btn.ghost` 只覆盖了边框、底色和内边距,宽度与上边距漏过来。在 flex 按钮行里 100% 宽度变成按比例收缩,把同行按钮挤窄。现有 24 处 `graph-btn ghost` 都带着这两条,只是多数单独一行看不出来。
- 根治(2026-11-28):`styles/canvas.css` 的 `.graph-btn.ghost` 补 `width: auto; margin-top: 0`。只动 graph-btn,全局 `button.ghost` 不改,账号页、角色规则页的 `ghost` 按钮外观不变。24 处逐一在本地核对过:
  - 23 处 `<button>`:flex 按钮行里的(实体卡槽位行、四个确认框底部 `.slot-confirm-actions`、「先去定妆照 / 跳过」、首帧墙卡片底部、对白配音行、配乐「上传音频」、视频 Prompt 的「复制」与首帧格)回到自然宽、去掉 16px 上边距,同行按钮不再被挤成两行或错位;grid 单元和纵向 flex 里的(选择卡的选项与效果「✕」、对白「✕」、「加变量效果」)本来就被拉伸,宽度不变,只去掉上边距。
  - 1 处 `<a>`(视频「到资产库查看」):全局规则只匹配 `button`,本来不受影响。
  - 条件编辑器的 `.graph-guard-row > button` 与 `.shot-voice-ops > button` 是之前的局部兜底,还管收缩与不换行,保留。「图鉴名称」弹窗沿用不带 `ghost` 的 `graph-btn`,不回退。
- 核对时顺手修的两处(都是按钮收回自然宽后才露出来的旧问题):视频 Prompt 弹窗的 `.vp-label` 补 `flex-direction: row`(P-82 同类,标题在左、「复制」在右);对白编辑行的 `.beat-line-edit` 改成 `.graph-panel-row.beat-line-edit`,原单类选择器被同文件后面同优先级的 `.graph-panel-row`(两列)盖掉,三列布局从没生效,「✕」一直掉在下一行(见 P-103)。
- 以后:行内次要按钮直接用 `graph-btn ghost`;表单卡底部要整宽的次要按钮用不带 `graph-btn` 的 `ghost`。

#### P-103 · `.graph-panel-row` 是两列 grid,会吞掉组件类的排法(2026-11-28)
- 现象:对白编辑行「说话人 | 台词 | ✕」的「✕」掉到下一行;选择卡选项首行「序号 | 文案 | ✕」同样;选择卡效果行排成 2×2。
- 根因:`canvas.css` 的 `.graph-panel-row` 是 `display: grid; grid-template-columns: 1fr 1fr`。①`.beat-line-edit` 写了三列,但它在同文件里排在 `.graph-panel-row` 前面,同优先级被盖回两列;②选择卡的 `.choice-fx-row`、`.choice-opt-no` 写的是 `flex`、`flex-shrink`,父元素是 grid,这些属性从 2026-09 起就没生效过。
- 对策:在 `.graph-panel-row` 上换排法时用复合选择器(如 `.graph-panel-row.beat-line-edit`、`.graph-panel-row.choice-opt-head`),并显式写 `display` / `grid-template-columns`;写完看一眼计算样式。已修对白行与选项首行;效果行仍是 2×2(变量名较长,单行会截得更短),要改单行另议。

#### P-105 · 挂载标记只在清理时置 false,开发模式下一直是 false(2026-11-28)
- 现象:C9 画卷背景本地试用时,生成任务已经就绪(轮询拿到了地址),面板却一直停在「生成中」。对白配音、回响配音面板同样写法,开发模式下配音完成后不会写进草稿。
- 根因:写成 `useEffect(() => () => void (alive.current = false), [])`,`useRef(true)` 只在首次渲染赋值。开发模式 StrictMode 会挂载、卸载、再挂载一次组件,第一次卸载把标记置成 false,再挂载时没人置回 true,之后所有 `if (!alive.current) return` 都提前返回。生产构建不重复挂载,所以线上正常、本地坏。
- 对策:挂载时置 true、卸载时置 false:`useEffect(() => { alive.current = true; return () => void (alive.current = false); }, [])`。异步回填类面板在本地至少走通一次完成后的路径(生成可用桩替代)。

#### P-113 · 分支图布局不认选择线,长剧情排成楼梯(2026-11-29)
- 现象:线上《海底两万里·改编》(36 个节点,三个分叉都靠选择卡选项跳转)在剧情分支画布上排成几段对角楼梯,画布撑到 4360 × 5460,「适应画布」缩到 18%。没有已存布局的作品打开即如此;存过一次就带进发布包,剧情回廊也是楼梯。
- 根因:编辑器 `assignY` 与 `computeDepth` 只沿 `graph.edges` 分层和遍历,选择线(接口的 `choiceLines`)只在长卷模型算可达性时合并过。选择点之后的节点没有入边,落进末尾「孤立节点」兜底:`600 + 行号 × 170` 一镜一行,列号又从 0 重数。玩家端兜底 `autoLayout` 有同一个盲区,两处还各有一份深度函数与间距常量,修一处另一处照旧。
- 对策:布局纯函数收进 `@actiwave/story-map`(`layoutStory` / `computeDepth` / `autoLayout`),判定线与选择线一起算,问询回跳与成环的线不参与深度;编辑器初始加载、自动布局、历史版本恢复、剧情回廊兜底与分章画卷都传选择线。已存成楼梯的作品用「自动布局 → 全部重排」修列位(ADR-065)。以后凡是按图结构算位置、顺序、编号的地方(大纲、路径、回廊「第几幕」),都要问一句「选择线算不算」,并用分叉全靠选项的作品做用例。另一半坑在分叉的行规则:多个后继一律上下对称展开时,主线经过一个「闯过去 / 选错 → 坏结局」的险关就上移一行,一长串险关又排成楼梯;分叉要先认主干(往后走得最远的那支)走直线,旁支挂两旁。用例要有「长主链挂很多坏结局」的形状。

#### P-118 · 分镜页的 `?? []` 复发 P-39:作品查询晚到时整页加载偶发白屏(2026-12-01)
- 现象:线上直接打开或刷新 `/create/projects/<id>/graph/shot/<shotId>`,约一半概率白屏「Application error: a client-side exception has occurred」,控制台是 Minified React error #185(Maximum update depth exceeded),调用栈落在 `setNodes`。从剧情分支大纲点「打开」进同一页(客户端跳转,作品查询已有缓存)从不出现。给《海底两万里·改编》改剧本时反复遇到。
- 根因:分镜页写了 `const variables = project?.variables ?? []`。分镜查询先返回、草稿已就绪而作品查询还在路上时,每次渲染都得到一个新的空数组,变量卡的 `useMemo` 跟着失效,节点重建 effect 每次都重跑并 `setNodes` 一个新数组,又触发重渲染。报错位置在 `<ReactFlow nodes={nodes}>`:React Flow 在工作台视图里也挂着(`canvas-dormant`),每次新的 nodes 都同步写进它的 store,嵌套更新超过上限就抛 #185,整页卸掉。作品主题到达前主内容是隐藏的(`useWorkTheme` 的 pending),所以用户只看到空白。这是 P-39 的同一个坑:剧情分支页、作品画布页当时都改成了 `useMemo`,分镜页漏了。
- 对策:变量卡抽到同目录 `var-cards.ts` 的 `useVarCards`,作品没到时用模块级空数组;分镜页与设定集页的 `entities` 同样写法(分别被 `!draft`、`!data` 挡住,还没触发)一并改成 `useMemo`。回归测试两层:`var-cards.test.ts` 在 `renderToStaticMarkup` 里靠渲染期 setState 让同一实例连续渲染两次,断言作品没到时变量卡引用不变(web 没有 DOM 测试环境,这是能跑 hook 的办法);`ui-acceptance.pw.ts` 拦住作品详情、等分镜先到,断言没有 #185。规矩:进 effect 依赖链的派生值,兜底不写 `?? []` / `?? {}` 字面量,改用依赖 query data 的 `useMemo` 或模块级常量;给编辑器页写 UI 用例时,把它用到的查询轮流放慢一次,看先到后到的各种顺序。

#### P-124 · 区域守卫按路径查权限又包着整个壳:每点一次侧栏都像整页刷新(2026-12-08)
- 现象:创作端作品内第一次点左侧栏某一项(人物与场景、首帧墙、路径表、发布……),侧栏和主内容一起消失,只剩顶栏和居中的「加载中…」,随后整页重画,看着像浏览器刷新;60 秒内再点同一项不会。管理端同理。路由本身没问题:共享布局加 `next/link`,线上也确认是站内跳转。
- 根因:`app/create/layout.tsx` 里 `RequireAccess` 包着 `CreateShell`(侧栏 + 主内容)。守卫按 ADR-012 用当前 `pathname` 查 `useCan`,查询键 `["can", path]` 每条新路径都是一次新查询,`isLoading` 为真时守卫返回 `<Loading />`,整个壳被卸载。壳回来后,新页面自己的首屏查询又让内容区再转一次「加载中…」。
- 对策:`useCan` 加 `keepPrevious`(`placeholderData: keepPreviousData`),守卫打开它:新结论回来前沿用上一条路径的结论,壳不动;新路径被拒时结论回来再换成无权限提示,数据仍由 API 鉴权兜底。作品内各页首屏要的查询抽成 `creatorProjectQueries`,`lib/project-prefetch.ts` 在进入作品后空闲时、以及指针移上 / 聚焦 / 按下侧栏或底部标签栏某一项时只补缓存里没有的(`staleTime: Infinity`,编辑器的已有数据不碰),新页面直接用缓存画出来。核对办法:给 `.admin-sidebar` 打标记,点侧栏后看节点是否还是原来那个(验收时要确认跑的是新构建,`next-server` 进程名里没有 `server.js`,`pkill -f server.js` 杀不掉旧服务)。以后包着壳的守卫或 provider,查询键随路径变时都要保留上一份数据,不能在加载中返回占位把壳换掉。

#### P-132 · 只改查询串的浏览器后退让页面卡几秒(next-view-transitions,2026-12-17)
- 症状:新分镜页按回车打开弹层(`?edit=` 新增一条历史),浏览器后退关闭弹层后,页面停在后退前的样子三四秒、点什么都没反应,随后控制台报「Transition was aborted because of timeout in DOM update」。
- 根因:next-view-transitions 在每一次 popstate 里调用 `document.startViewTransition`,更新回调返回的 promise 要等 `usePathname()` 变了才 resolve;只改查询串时路径不变,promise 一直不完成,浏览器等到超时才放弃转场,期间页面停在截图上。
- 对策:根布局挂 `SearchOnlyPopstateGuard`(components/popstate-guard.tsx):捕获阶段先接住路径没变的 popstate,只在这一次派发里把 `startViewTransition` 换成立即完成的版本,派发完马上换回。不改依赖本身(不打补丁)。

#### P-133 · 受控 React Flow 节点不回写尺寸,`useNodesInitialized()` 永远是 false(2026-12-17)
- 症状:新分镜页的节点由排布算出、每次渲染重建,`onNodesChange` 只处理拖动;首屏「整图入屏」放在 `useNodesInitialized()` 之后,结果一直不执行,画布停在默认视口。
- 根因:React Flow v12 量出来的尺寸以 dimensions 变更交给 `onNodesChange`,受控模式下由调用方写回节点的 `measured`;不写回,节点就一直没有 measured。
- 对策:尺寸由排布定死的节点直接在数据里给 `measured: { width, height }`(和 width/height、style 一致);要靠 React Flow 量尺寸的受控节点必须用 `applyNodeChanges` 写回 dimensions 变更。

#### P-140 · 自己做的指针拖动被浏览器的原生拖放抢走(2026-12-20,ADR-086)
- 现象:小秘书的顶栏入口(以及浮动图标)按住往下拖,慢慢拖能变成浮动图标;拖得快、或者在分镜页、侧边栏上方拖时,图标跟到一半就不动了,松手什么也没发生。
- 根因:最初在指针移动超过 6px 后才 `setPointerCapture`。指针一快,捕获前已经离开按钮,后面的 `pointermove` 发给了别的元素;指针下面如果是链接(侧边栏的 `admin-menu-item`)或图片,Chrome 会先起原生拖放(`dragstart`),随后对我们的指针发 `pointercancel` 和 `lostpointercapture`。
- 对策:`pointerdown` 时立刻 `setPointerCapture` 并 `preventDefault()`(挡掉原生拖放和选字,点击照样触发),按钮上加 `touch-action: none`;过了阈值才算拖动,拖动之后的那次 click 在捕获阶段吞掉(`components/assistant/assistant-float.tsx` 的 `usePointerDrag`)。以后自己写拖动都照这个顺序。

### 播放器与导出

#### P-108 · 编辑器只在首次初始化,重取的新摘要被丢掉(2026-11-29)
- 现象:在分镜页改了导演意图,回到剧情分支打开「改名与简介」,面板里还是改前的意图;这时保存会拿旧意图和旧版本去写。
- 根因:分支图页为了不覆盖未保存的编辑,只在第一次拿到图数据时初始化(`initializedLineRef`)。回到页面时 React Query 先给缓存,初始化用了旧数据,随后重取的新数据被这道闸挡掉;分镜页保存后也没让分支图的缓存失效(画布栈里分支图可能一直挂着)。
- 对策:分镜摘要(标题、意图、章节、首帧、版本)不是画布的编辑状态,另起 effect 跟随 `data` 更新,只改摘要与卡片标题,不动节点位置和图结构;分镜页保存成功后失效 `[creator, projects, id, "graph"]`。以后凡是「只初始化一次」的编辑器,要分清哪些是编辑状态、哪些是只读的服务端数据,后者照常跟随重取。

#### P-110 · 章节结算接管结局页按钮时,「去关键选择处」悄悄没了(2026-11-29)
- 现象:有章节的作品走到结局,结局页有结局提示,却没有「去关键选择处」;点「继续」进结算页,也只有剧情回廊、重新开始、主菜单。没有章节的作品正常。
- 根因:ADR-064 D7 让结局之后接本章结算,结局页底部只留「继续」与「聆听回响」,重新开始、回廊、主菜单挪到结算页。`EndScreen` 的「继续」分支是另写的一组按钮,只放了这两个;ADR-063 C1 的关键选择按钮(`seal` 版式没标时的「从关键选择重来」)两边都没放。C1 的测试与截图矩阵用的试衣间作品要么有结局信息、要么有章节,没有两者都有的组合。
- 对策:「继续」分支也放关键选择按钮,紧挨提示;`recap.test.tsx` 加了有结算时仍显示「去关键选择处」的用例。以后一个新流程接管某页的按钮时,先列出这页现有的全部按钮(含其他 ADR 加的)再决定各去哪里,测试夹具里放一个新旧功能都打开的组合。

#### P-111 · 壳自检把纹样包声明里的相对文件名当媒体去加载(2026-11-29)
- 现象:Windows 导出走查(Shell (Windows) 工作流 `export` 模式)的自检报 76/78,失败的两张是 `backdrop/landscape.webp`、`backdrop/portrait.webp`;同一个包里标题页与回廊的全景都正常。
- 根因:`collectMedia` 深遍历发布包,凡是以媒体后缀结尾的字符串都收。唐·宫阙纹样包声明 `skin.pack.player.backdrop` 里写的是素材的相对源文件名,不是地址;播放器只读 `skin.assets` 里导出时改写过的 awpkg 地址,从不加载它们。
- 对策:自检只收 `http(s):`、`awpkg:`、`asset:` 开头的地址(壳源码已改,下次发壳生效);工作流对 0.3.11 及以前的壳的报告同样只统计地址。发布包里放了不是地址的文件名时,别再按后缀判断媒体。

#### P-112 · Windows 导出 App 开不了 WebView2 远程调试端口(2026-11-29)
- 现象:按 Playwright 与微软文档的做法,启动 exe 前设 `WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS=--remote-debugging-port=9222`,又按 exe 名写了 `HKCU\Software\Policies\Microsoft\Edge\WebView2\AdditionalBrowserArguments`,端口始终没有监听,`connectOverCDP` 报 `ECONNREFUSED`。
- 根因:wry(0.57)创建 WebView2 环境时总会调用 `set_additional_browser_arguments`(默认 `--disable-features=msWebOOUI,…`,开了自动播放还有 `--autoplay-policy=…`)。在 GitHub Windows 机(WebView2 157)上看 `msedgewebview2.exe` 的命令行,只有这几个参数,环境变量与注册表都没进去。
- 对策:导出包的 Windows 走查改用 UI Automation(`apps/shell/scripts/play-check.ps1`,按按钮的无障碍名字查找并调用 Invoke),不改壳。以后真要 CDP,得在壳里读一个环境变量拼进 `additional_browser_args` 再发壳。

#### P-116 · 双缓冲槽按视频地址认「这一拍」,同一条视频再次成为当前拍时不重播(2026-11-30)
- 现象:《最后的商队》第一章靠 ADR-050 让多个拍共用一条视频。实测「立约」拍 1 → 选「先不译」→「再说一遍」拍 1(同一条视频),以及问完「问星」回到卡上再问「问营地」(两镜共用「对方反应」),这一拍画面停在末帧,提示一直是「视频播放中…」;第一次看的玩家点击也不放行,只能退出。同一镜里相邻两拍共用一条视频时,第二拍不重播,停在末帧约 0.2 秒就被跳过。制作方只能把共用视频无损重新封装一份上传绕开。
- 根因:`GameScreen` 的双缓冲槽只记视频地址,换拍时的判断全按地址:下一拍地址等于活跃槽的就当「同一拍重渲染」原样不动;等于另一个槽的就直接翻过去;kick 见元素 `ended` 或 `currentTime > 0.1` 就当「已经播过」不再起播。两个槽里留着的都是播完的元素,不会再触发 `ended`,`videoDone` 永远不置位,自动连播一直等。`videoDone` 的重置也按地址,相邻两拍地址相同就不重置,第二拍直接放行。坏结局后「去关键选择处」再选同一个坏结局,或换一个第一拍是同一条视频的选项,本身不会卡:结局页是单独的画面,游戏画面回来时重新挂载,两个槽是空的。
- 对策:槽按「这一次播放」认(`packages/runtime-react/src/screens/video-stage.ts`)。引擎每进入一拍就发一条新的 `RENDER_BEAT`(回到同一拍、读档重发也是新的一条),`playIdOf(cmd)` 给它编号;换拍重置、安排槽、kick、`ended` 放行、快进快退都按编号。新的一次播放总是放进非活跃槽,元素的 key 带编号,换了播放就是新元素、从头加载;载好(`canplay`)再翻转,翻转前旧画面停在末帧,不落黑,走的是和换不同视频完全一样的路径。导出 App 用同一套 `runtime-react`,导出包里同一资产是同一个 `awpkg://` 地址,同样受影响:随壳 0.3.13 生效,已导出的作品要重新导出(P-94)。用例 `video-stage.test.ts` 照 GameScreen 的接线模拟视频层,用真实引擎跑问询回卡、卡前刚播完的那条、坏结局回关键选择(重新挂载与不重新挂载两种)、相邻两拍共用。以后给视频层加「播过没有」一类的判断,按播放编号,不要按地址,也不要拿上一次播放留下的元素状态。

#### P-117 · 新一拍的视频载不出来时这一拍停住:error 只认活跃槽,等 canplay 没有超时(2026-11-30)
- 现象:新一拍的视频加载失败(地址不存在、断网、文件损坏)时,画面停在上一拍的末帧,提示一直是「视频播放中…」,自动连播不走,第一次看的玩家点击也不放行,只能退出。网络挂起(既不就绪也不报错)时同样停住。试衣间 `?video=broken` 实测:旧代码过了 20 多秒仍停在这一拍。
- 根因:换拍时新视频先放进非活跃槽加载,载好(`canplay`)才翻成活跃槽。`error` 的放行只认活跃槽,新元素在翻转之前就失败时它还不是活跃槽,事件被忽略,`videoDone` 永远不置位。起播看门狗(P-49)也只在翻转之后才装,等 `canplay` 的这一段没有任何超时。P-116 之前就是这样,修 P-116 时发现的。
- 对策:`error` 按「承载这次播放的槽」放行(`holdsPlay`:活跃槽和待翻转的槽都算,上一拍的元素迟到的 `error` 不算)。失败的拍按没有视频的拍计时(`durationMs`,上限 8 秒),不按视频拍的 120 毫秒,台词不会一闪而过;画面留在上一拍。久载不出(`awaitsPlay` 持续 8 秒)时只放行点击,提示改为「点击继续」,不自动跳过;之后载好了照常翻转开播,不再放行。用例在 `video-stage.test.ts`。试衣间加了 `?video=ok|broken|hung`:三拍都挂视频,第二拍分别是同一条、不存在的地址、永远不回应的地址,可在浏览器里复现。随壳 0.3.14 生效,已导出的作品要重新导出(P-94)。

#### P-49 · 嵌入式浏览器对 JS `video.play()` 无手势媒体强制暂停;须 autoPlay 属性挂载 + muted attribute
- 症状:播放器视频元素 `readyState=4`、`play()` promise 成功,`playing` 事件后 ~1ms 被 `pause`——且调用不经 JS(prototype 补丁抓不到栈),元素不重建。手动 `autoplay=true + load()` 却能正常播。
- 根因:ZCode IAB/部分嵌入式 Chromium 对「非 autoplay 属性发起的无手势播放」执行强制暂停(muted property 与 attribute 均为 true 也拦);另有 React 两个属性坑叠加——`muted` 与已挂载元素的 `autoPlay` 更新都**不写 DOM attribute/property**。
- 对策:①video 元素始终带 `autoPlay` 属性挂载(原生自动播,政策信任);②ref 回调里 `el.setAttribute("muted","")` 补 attribute;③需要「稍后自动播」时置 `el.autoplay = true` 后调 `el.load()`(load 算法末尾按 flag 自动播放);④下一拍预载用 `fetch→Blob→objectURL` 而非预挂 video 元素,换拍秒开且无预载槽误播问题。
- 2026-09-10 修正与补充:⑤muted attribute + autoplay flag 的 `load()` 路径**不受**该政策拦截(修复 P-50 竞态后,连 IAB 内也全程无手势三拍连播成功)——政策只拦 JS `play()`;⑥kick 后挂 500ms 停摆看门狗(仍停 0 帧则放行点击推进),兜底 iOS 低电量等更严场景。

#### P-50 · 双缓冲槽内存原始 url,不可被 Blob 升级改写——否则 kick 比对永不匹配(换拍卡死)
- 症状:《雨停之前》自动连播第二拍起视频停在 0 帧永不播,`videoDone` 不置位→点击也不放行,死锁;且时序相关(网络快慢决定是否复现)。
- 根因:blob 预载完成时,「Blob 升级 effect」把非活跃槽 `slots[i].url` 从原始 url 改写成 blob objectURL;而 kick/槽翻转的匹配用 `slots[i].url === beatVideo`(原始 url)——blob 先于翻转就绪的时序下永不相等,kick(autoplay+load)不执行。
- 对策:槽内统一只存**原始 url**(匹配语义稳定),blob 仅在渲染层 `src={srcOf(slot.url)}` 动态解析,`blobTick` state 变化本身驱动重渲染完成 src 升级——不存在「改写槽」的 effect。
- 补充(2026-11-30,P-116):kick 与翻转现在按播放编号匹配,不再比对地址;槽里仍只存原始地址,Blob 只在渲染层换,这条规矩不变。

#### P-51 · Flutter 播放器 PoC 坑单(ADR-035 前置验证,2026-09-10)
PoC 项目在 `tmp/awplayer-poc`(仓库外,不进 git);结论:macOS+iOS 双端全流程闭环,Flutter 路线可行。
1. **flutter_js 胶水层入参约定**:Dart 侧 `__aw.send(${jsonEncode(event)})` 把对象字面量直接内联进 JS,胶水层若签名收 `eventJson` 再 `JSON.parse` 会把对象字符串化成 `[object Object]` 炸 JSON Parse error。对策:胶水层兼容两种入参(`typeof x === 'string' ? JSON.parse(x) : x`);Node 验证时必须用与 Dart 相同的「对象直传」调用约定,否则测不出。
2. **flutter_js API**:`JsEvalResult` 取值是 `.stringResult` 不是 `.string`(旧文档/教程常见错误);macOS/iOS 默认后端是 JavaScriptCore(非 QuickJS),本 PoC 引擎代码纯 JS 无兼容问题。
3. **media_kit 包族按 audio/video 分,不按平台分**:没有 `media_kit_libs_macos`(pub 上不存在);视频用 `media_kit + media_kit_video + media_kit_libs_video`,音频-only 才用 `media_kit_libs_audio`,两者不可混装。macOS 需在两个 entitlements 里开 `com.apple.security.network.client`。
4. **引擎桥资产**:runtime-core 的 CJS dist external 依赖 `@actiwave/dsl` 不能直接用;须 esbuild `--bundle --format=iife --global-name=xxx` 打成单文件(784KB,含 zod+dsl),QuickJS/JSC 直接 eval,init 1ms、事件桥 0~1ms。
5. **SelectCandidateView 字段是 `storylineId` 不是 `id`**(runtime-core/engine.ts);写错引擎返回空 commands(不报错),UI 再 `firstWhere` 无 orElse 就红屏 "Bad state: No element"。壳层对空 commands 应视为引擎 no-op 保持现画面。
6. **flutter run 热重载在后台进程**:无法向 stdin 敲 r/R;对 flutter_tools dart 进程发 `kill -USR1`(hot reload)/`USR2`(hot restart)等效。
7. **本机 Flutter 环境**:`.zshrc` 写的是 `/Users/softwind/SDK/flutter`(大写),实际目录 `/Users/softwind/sdk/flutter`(小写)——非交互 shell(工具链)不读 .zshrc 且 macOS 大小写不敏感会掩盖问题;AI 协作时在命令里显式 `export PATH=/Users/softwind/sdk/flutter/bin:$PATH`。Xcode 需 `sudo xcode-select --switch /Applications/Xcode.app` + `sudo xcodebuild -runFirstLaunch`(一次性)。
8. **Android 模拟器是 libmpv 视频渲染的死角**:①模拟器 goldfish GLES 不给 NDK 应用开 EGL,`vo=gpu` 报 "Could not create EGL context for GLES 2.x" → 播放 83ms 即 abort(伪 EOF 触发 completed);`-gpu swiftshader_indirect` 同样失败。②`vo=mediacodec_embed`(MediaCodec 直渲 Surface,绕开 GL)能避开 EGL,但模拟器软解帧到不了 Surface(t=0 反复)。媒体链路验证必须用**真机**(adb 走 USB 即可);media_kit 自带模拟器检测("Enforcing S/W rendering")说明这是社区已知限制。③旁证修复:模拟器网络流播 mp4 有伪 EOF,Dart `http` 下载到应用文档目录后播本地文件(等价 .awpkg 离线形态)是正解。④flutter_js 在 Android 用 QuickJS,无 `BigInt` 全局,zod v4 模块初始化即炸——胶水层前置 BigInt shim(引擎链路不走 bigint 运算,shim 足够)。⑤Flutter 3.47 模板 AGP 9.1 + Kotlin 2.4 对老插件强校验 Java/Kotlin jvmTarget 一致性(flutter_js Java11/Kotlin1.8、package_info_plus Java17/Kotlin?)——根 build.gradle.kts 的 `subprojects { afterEvaluate { tasks.withType<KotlinCompile> { compilerOptions.jvmTarget = 17 } + android.compileOptions 17 } }` 统一拉齐(任务级 afterEvaluate 覆盖会被插件配置盖回,必须在 android 扩展级设置)。

#### P-52 · builder worker 跑 flutter:PATH 与 shell 陷阱(2026-09-10)
- 症状:builder 内 `spawn("flutter", ...)` 报 ENOENT(命令找不到);改 `zsh -lc "flutter ..."` 报退出码 127(zsh login 只读 .zprofile 不含 .zshrc,flutter 在 .zshrc 里);改 `zsh -ic` 后参数被空格拆散(`'flutter' 'build' 'macos'` 被当单个带空格参数,flutter 报 "Could not find a command named ' b u i l d '")。
- 根因:非交互子进程不读 .zshrc;`-l`(login)读 .zprofile 不读 .zshrc;`-i`(interactive)读 .zshrc 但参数数组在 spawn 里被错误拼接。
- 对策:builder 内 `spawn("zsh", ["-ic", "flutter build macos --release"])`——命令与参数拼成一个字符串(内部安全,cmd 来自代码常量);启动检测 `zsh -ic "command -v flutter"`。`-i` 会打 gitstatus 告警(无害,exit=0)。
- 附带:`.zshrc` 里 flutter 路径大小写(`/Users/softwind/SDK/flutter` vs 实际 `/Users/softwind/sdk/flutter`)在 macOS 大小写不敏感下被掩盖,非交互 shell 不读 .zshrc 时暴露——AI 协作/CI 显式 `export PATH` 最稳(见 P-51 #7)。

#### P-74 · iOS WKWebView(Tauri)里 `window.confirm` 不弹窗(2026-11-21)
- 现象:App 里点「删除下载」毫无反应。
- 根因:WKWebView 的 JS 对话框要宿主实现 UI 代理,Tauri 默认没有,`confirm()` 直接返回 false(`alert`/`prompt` 同理)。
- 对策:壳层一律用应用内确认面板(`LibraryApp.tsx` 的 `ConfirmSheet`),不用浏览器原生对话框。

#### P-75 · iOS 横竖屏切换后部分文字被自动放大(2026-11-21)
- 现象:从横屏播放器返回竖屏作品库后,部分按钮与说明文字明显变大。
- 根因:iOS WebKit 的 text-size-adjust 默认 auto,旋转时按横屏宽度放大文字且不还原。
- 对策:`apps/shell/index.html` 设 `html { -webkit-text-size-adjust: 100%; text-size-adjust: 100% }`。

#### P-98 · 带保留字体名(RFN)的 OFL 字体不能子集后沿用原名(2026-11-28)
- 现象:给蒸汽朋克挑西文字体时先选了 IM FELL English、Playfair Display,都是 OFL-1.1。
- 根因:这两款的 OFL.txt 写了 "with Reserved Font Name ..."。OFL 规定修改版不能使用保留名,子集化算修改;而发布时生成的 WOFF2 子集保留原名(`preserveNameIds` 含 1、4、6),等于以原名分发修改版。霞鹜文楷的附加许可明确允许子集保留原名,所以不受影响。
- 对策:选字体先看 OFL.txt 有没有 "Reserved Font Name";有就换一款(Apache-2.0 或无 RFN 的 OFL)。`PLAYER_WEBFONTS` 的 `license` 写明「无保留字体名」;google/fonts 按锁定提交下载,Dockerfile 按 sha256 校验。

#### P-100 · 按地址前缀放行的检查漏了导出包地址(2026-11-28)
- 现象:1B 上线后,唐·宫阙改编作品导出的 Mac App 里回廊没有全景,退回旧纹理;网页版正常。
- 根因:导出时 `/api/files/…` 改写成 `awpkg://…`,Mac/iOS 壳再换成 `awpkg://localhost/…`(Windows/Android 是 `http://awpkg.localhost/…`)。`backdropOf` 为防 CSS 注入只认 http(s) 与 `/` 开头的地址,把 `awpkg://` 当成不合格丢掉。试衣间、单测、矩阵都用站内路径,测不出来。
- 对策:地址白名单加上 `awpkg://`,单测覆盖三种导出地址。以后凡是按前缀放行地址的代码,都要把导出包里的形态算进去;验收导出相关改动要实际导出一次。

#### P-104 · 形状按钮不写高度会被压成细条(2026-11-28)
- 现象:C6 身份题卡的「领取身份」在唐·宫阙主题里是一条十几像素高的红条,云头端饰挤在两侧;无主题与霓虹主题正常。
- 根因:`PlayerButton` 在 `player.button` 不是 `rounded` 时改画名牌外形,样式只取 `shapedStyle`(尺寸与排版),不继承 `menuBtn` 的内边距与行高。只给了 `minWidth`,高度就只剩一行字。
- 对策:`shapedStyle` 一律写明 `height`、左右 `padding` 与 `fontSize`(参照 `peekBtn`、`identityBtn`),紧凑模式另给一套;新按钮至少看一张唐·宫阙与蒸汽朋克的矩阵截图。

#### P-107 · 引擎加了新的停顿阶段,路径穷举没跟上(2026-11-29)
- 现象:作品给某一章写了结算后,剧情分支画布左下角「走不到」与路径表把这一章之后的分镜和结局全报成走不到(线上验收副本一保存就多出 6 个分镜);删掉结算又恢复。
- 根因:ADR-064 给引擎加了 `recap` 阶段,跨进后面的章时先停在结算页等玩家点「下一章」。`paths.ts` 的穷举只认 `beat`、`choices`、`ended`,遇到 `recap` 按「意外的状态」记成 error 停止展开。引擎单测、播放器都覆盖了结算,路径穷举没有带结算的用例,所以测不出来。
- 对策:穷举的每一步经 `step()` 推进,停在结算页就替玩家 `CONTINUE`;`paths.test.ts` 覆盖「写了结算与没写结算穷举结果一致」与选项直接跳进后面的章。以后引擎再加需要玩家确认的阶段,同步改 `paths.ts` 并补用例。

#### P-119 · bar 按钮主操作用了强调色底上的字色,可 bar 不填底:纸面上字几乎看不见(2026-12-01)
- 现象:深色主题、`player.button: bar`、`player.panel: scroll` 的作品里,设置页「关闭」与退出确认「继续游戏」(主操作)的字几乎看不见,旁边的普通按钮正常。逐个预设算下来不止纸面:12 个预设里 11 个中招(只有 `egypt` 不受影响),浅色主题在任何面板上、强调色偏亮的深色主题(鎏金、霓虹等)在深色面板上,bar 的主操作与悬停中的选项字对底都只有 1.04–1.26:1。
- 根因:`usePlaqueShape` 按状态取字色,主操作(`primary` / `active`)一律用 `onAccent`,即「压在强调色底上的字色」。其他外形主操作确实填强调色底;`bar` 只画上下两道线和一层半透明面板色,`fill` 是 `none`,`onAccent` 直接落在面板底上。强调色偏深时 `onAccent` 是白字,深色面板上碰巧看得见;换成纸面配色,或强调色偏亮(`onAccent` 是黑字)就消失。原有单测只看外形与尺寸,没有比对字色和它真正压着的底。
- 对策:字色跟着真正画出来的底走。`bar` 保持不填底(同长卷 bar 名牌),主操作的字也用 `ink`(推导保证对面板的 `surface` 与 `bg` 都 ≥ 4.5:1),主次靠描边加粗(1.6 对 1.2)区分。没用 `hl`:它只对 `surface` 保证 4.5:1,纸面渐变偏 `bg` 的一端有 5 个预设只有 4.37–4.48:1。`button.test.tsx` 对全部预设、深色面板与纸面两套配色、全部外形与状态断言字色对所压的底 ≥ 4.5:1。以后新增不填底或半填底的外形,先确定字压在什么上再选字色;`onAccent` 只配 `accent` 底。
#### P-120 · 贴底字幕的淡入按整条高度的百分比算,行数一多顶行就落在淡的那段(2026-12-01)
- 现象:《海底两万里·改编》换上深海主题(`subtitle: strip`)后,第一章那张很亮的版画镜头上,一拍里有四行对白时最上面一行偏淡,说话人名字的强调色尤其看不清;一两行的拍没有问题。
- 根因:`stripBox` 一个元素既留内边距又画底,底是 `linear-gradient(transparent, veil(.82) 38%, veil(.9))`。38% 跟着整条高度走:一行时约 30 像素,正好是上内边距;四行时约 70 像素,第一行就落在不透明度 0.3～0.8 的那段。试衣间和测试用的拍都只有一两行,没照出来。
- 对策:拆成两段。`stripFade` 是固定高度(桌面 28、紧凑 14)的淡入,不放文字;`stripBody` 放文字,底从头到尾不低于 `max(0.82, overlayAlpha)`(ADR-067 的压底不透明度)。紧凑模式的限高与滚动放在 `stripBody` 上,淡入段不跟着滚。`styles/subtitle.test.ts` 对每个预设检查文字底叠在纯白、纯黑画面上正文仍 ≥ 4.5:1。以后压在成片上的底凡是带淡入的,淡入段的长度用固定像素,文字不放在淡入段里;验这类版式要用行数最多的拍和最亮的画面。

#### P-121 · 带全景位图的纹样包升图形版本,新版本目录里要有图(2026-12-01)
- 现象:给唐·宫阙、蒸汽朋克、未来科技补主题背景(ADR-068)时图形版本从 1 升到 2。若只改 `version`,玩家端与发布包按 `packs/<id>/2/backdrop/*.webp` 取全景,对象存储里没有这个 key,回廊退回封面虚化;本地测试照样全绿。
- 根因:全景位图按纹样包版本分目录(ADR-061 补充五、补充九),服务端启动时只同步 `packages/theme/assets/<id>/<version>/` 下的文件,同一版本目录写入后不再覆盖。版本号同时管着矢量图形快照的键(`id@版本`)和位图目录,升前者就连带后者。
- 对策:升版本时把上一版的位图原样复制进新版本目录(git 里是同一份 blob,不增体积),在 `sources.md` 加一节说明位图未改;`packs.test.ts` 逐包核对 `packAssetFiles` 在当前版本目录里都存在。

#### P-122 · nginx 限流区换了键,reload 被拒却返回成功,线上继续跑旧配置(2026-12-07)
- 现象:部署「源站只认 Cloudflare 回源」(PR 4)后 deploy.sh 全绿、公网健康检查通过,但从服务器访问自己的公网 IP 仍拿到 200,源站封锁没生效;worker 进程启动时间还是 11 月 22 日。
- 根因:新配置把 `limit_req_zone` 的键从 `$client_ip` 改成 `$binary_remote_addr`。共享内存区在 reload 时不能换键(改大小同理),主进程记下 `[emerg] limit_req "auth_limit" uses the "$binary_remote_addr" key while previously it used the "$client_ip" key` 后整份新配置作废。`systemctl reload` 只负责发 HUP,照样返回 0;`nginx -t` 只校验语法,也通过。
- 对策:线上执行 `systemctl restart nginx`(80/443 中断约 1 秒)。deploy.sh 改用 `scripts/nginx-reload-checked.sh`:reload 后确认 worker 进程已更换,否则打印 error.log 末尾并让部署失败。以后改共享内存区的键或大小,要么部署时 restart,要么给区换新名字。

#### P-123 · 小屏布局按「固定个数 / 固定卡宽」写,模块一多就折行,折叠屏右侧留白(2026-12-07)
- 现象:手机竖屏作品内底部标签栏「发布」掉到第二行,标签栏占掉约 116px,还压住「资产」按钮;手机上设定集只有卡片区能滚(标题、分类、搜索固定在上方),390×844 下可滚区只剩约 400px;折叠屏内屏(约 784×852)首页与「我的作品」只有卡片区自己滚,首页可滚区只剩约 280px;卡片按固定宽度靠左排,一行两张时右侧空出一百多像素;390 宽手机顶栏「开始创作」「登录」「注册」各自折成两行。
- 根因:标签栏写死 `repeat(5, …)`,后来加了「首帧」成 6 个;「整页一层滚动」只套在手机档,没套折叠屏档;卡片栅格 `repeat(auto-fill, var(--card-width))` 配 `justify-content: start` 是给桌面宽屏用的;顶栏图形标的切换点(380px)低于常见手机宽度。
- 对策:首页(`.public-collection`)在所有尺寸都改成横幅、标题、筛选与作品区整页一起滚,分页条贴底(Cynthia 2026-12-07 确认的本意);标签栏改 `grid-auto-flow: column` 均分;列表页一层滚动扩到折叠屏档;设定集在手机档由 `.codex-library` 整页滚动、状态条贴底;宽 481–1199 的小屏卡片列宽均分整行;顶栏 ≤ 420px 换图形标、链接不折行。按固定个数写的栅格,增删模块时要搜一下有没有写死的列数。核对尺寸:390×844、344×882(折叠屏外屏)、741×832、784×852、884×1104、1104×884、844×390。

#### P-125 · 位图九宫格用 border-width 给切片宽度,小元素被边框撑大(2026-12-09)
- 现象:鹦鹉螺主题下,没有头像的人名题卡只有约 80px 高,面板的位图边框却有约 120px 高,下半截压到了字幕框上。
- 根因:面板边框(`player.panelFrame`)把四角显示宽度写成 `border-width: 60px`。边框宽度是盒子的一部分,上下两条加起来 120px,元素再矮也会被撑到 120px。铭牌、进度条轨道的写法相同,元素比两端切片之和还窄时也会撑宽。
- 对策:所有位图边框改走 `packages/runtime-react/src/screens/nine-slice.ts` 的 `nineSlice()`:`border-width` 恒为 0,显示宽度放在 `border-image-width`。按 CSS 规范,相对两边的宽度之和超过元素时,浏览器会按比例缩小,图始终贴着元素边。以后新增位图边框不要再直接写 `borderWidth` / `borderImage` 简写。

#### P-126 · 字距按中文调，英文界面字母被拉开（2026-12-10）
- 现象：英文界面的「Continue」「New game」「Settings」「Characters」等字母之间空得很开；同一组入口里「Codex」比「Story Gallery」大一号；「上次停在」后面跟着中文直角引号。
- 根因：样式表的字距（标题 0.3em、按钮 4px）是给汉字的，拉丁字母照搬就散了。入口名按字数缩字号（超过 5 个字就缩），英文按字母计数，长名被缩、短名不缩。标点与默认提示（「条件未满足」由引擎写进选项）写死成中文。
- 对策：`packages/runtime-react/src/styles/tracking.tsx`。样式表里每个字距都写成 `calc(原值 * var(--aw-track, 1))`（`makePlayerStyles`、紧凑覆盖、系统层统一过一遍，有测试守着不许写死）；播放器根节点带 `data-aw-root` 与界面语言的 `lang`，根节点里的规则按最近的 lang 设变量（中日韩 1，其他 0.2）。作品内容（作品名、人名、结局名、字幕、选项）按文字本身用 `scriptLang()` 带 lang，所以英文界面里的中文内容仍是中文字距。注意字距在声明它的元素上算好后才往下继承：lang 要挂在写字距的那个元素或它的祖先上；夹在界面文案里的一段内容用 `<Content>`，它会重新声明字距。入口字号改成整组实测（`FitGroup`），一组取最小缩放。标点（冒号、并列分隔、引号、未知占位）进 `strings.ts`，引擎不再产出界面文案（选项没写提示时不带 `hint`，播放器给默认提示）。

#### P-127 · 长度上限按字数算，英文名被截成半个词（2026-12-10）
- 现象：英文版里图鉴分类名「People of the City」只剩「People o」、「Lantern Almanac」只剩「Lantern」；作品名「A Letter Beneath the Lanterns」在左侧标题布局里折成三四行，把菜单挤到探索条上。
- 根因：上限（图鉴名称 8 个字、标题字号）是按汉字定的。8 个汉字能写一句话，8 个字母连一个名字都写不完；英文同样意思要的字母数是汉字的两三倍。
- 对策：长度一律按显示宽度算（`displayWidth()`，`packages/dsl/src/localization.ts`：中日韩 1，拉丁 0.5），引擎截断（`normalizeCodexLabels`）、接口校验（`CodexLabel`）与创作端输入框同一把尺。作品名在 `screens/title.tsx` 里实测行数，超过 `TITLE_MAX_LINES` 行就二分缩字号（最小 0.5 倍），窗口尺寸与字体加载后重量。新的长度上限都按显示宽度写，不要按 `.length`。

#### P-128 · 折行按钮的端饰压到字上（2026-12-10）
- 现象：手机上「条件未满足」的长选项折成两行加一行提示，按钮两端的花饰变得很大，往里压到文字上（唐风、蒸汽、装饰艺术、深海几套都有，英文更明显）。
- 根因：`usePlaqueShape` 按按钮实测全高缩放端饰（`scale = 高 / 26`），内缩 `inset = 高 × 0.5`；而按钮的左右内边距是固定的。按钮被字撑高，端饰与内缩跟着长，内边距却不变。
- 对策：端饰按样式里的 `min-height`（单行时的高度）定大小，`useBoxSize` 一并量出 `minH`；没写 `min-height`（写死 `height` 的按钮）时照旧按全高。名牌路径仍按全高画，只有端饰不再随折行变大。

#### P-129 · 折行选项的「▸」单独占一行（2026-12-11）
- 现象：深海主题的选择卡里，英文选项折成两行时，前面的「▸」独自留在上一行正中，文字整段落到下一行；锁定选项的「🔒」同样。中文选项短、一行放得下，一直没暴露。
- 根因：形状按钮的内容区是允许换行的 flex（为了让条件提示另起一行），直接写的文字成了匿名 flex 项，按整句宽度排；整句比标记后剩下的宽度长，就整段换到下一行。圆角按钮不换行，没有这个问题。
- 对策：`ShapedButton` 把直接写的文字包成 `flex: 1 1 0%; min-width: 0; max-width: max-content` 的一段：从零宽起排，先和标记同排，再长到整句宽为止，放不下就在自己的宽度里折行；短的不撑满，整组照样居中。元素子节点（标记、提示）原样。测试守着包法。

#### P-141 · 弹层打开时「资产」标签浮在弹层上面；弹层盖住小秘书面板（2026-12-23）
- 现象：分镜页打开节点编辑弹层后，「资产」标签压在弹层中间；小秘书停靠时弹层和遮罩伸进面板那一列。
- 根因：资产栏挂在 `body` 上、层级 102（为了盖住侧边面板），而分镜页弹层（55）、确认框（70）、样式面板（60）、收起式导航（79）都比它低；遮罩让位用的 `--assistant-dock-width` 只有样式里读，没有任何地方写。
- 对策：`body:has(…遮罩…)` 时资产栏和标签降到 50（`styles/controls.css`）；新增层级低于 102 的全屏遮罩要加进这条规则。分镜页在 `.shc-page` 上按 `useAssistantDockWidth()` 写 `--assistant-dock-width`。

#### P-142 · 小秘书的对话一长，修改全部不执行、最后只回一个词（2026-12-23）
- 现象：让小秘书通读 38 镜再改，一排修改都报 “was not executed: the response hit the output token limit”，再往下一步只回了一个 token，这一轮却记成答完；生成视频的确认卡一直没出来。后台把输出上限调到 64,000 也没用。
- 根因：`kernelModelOf` 没把模型的上下文长度告诉内核，内核按默认的 128,000 算。Pi 发请求前会按剩下的位置压低 `max_tokens`（`clampMaxTokensToContext`），对话到 10 万 token 时只剩约 17,000，思考就用掉大半；Pi 又会把被截断那一步的工具调用整批判为没执行。再下一步剩余为负，压到下限 1。实际用的 DeepSeek V4.1 Flash 是 1,000,000。
- 对策：`packages/llm` 的 `aicloudContextWindow` 按模型系列给上下文长度（值取自网关 `GET /v1/models` 的 `context_window`），接新模型时要补一行。认不出的模型可以在后台「模型」页直接填上下文长度。对话到了模型的压缩阈值会自动压缩（ADR-093）。内核在预占之前自己算剩余位置，不到 4,096 就不发请求，先压缩一次再试，还不行就以 `context_full` 结束，界面提示新建对话；被截断的工具调用换成中文说明，让模型分步重发，连续两步被截断就以 `length` 收尾。

#### P-143 · 空白作品打开剧情页，连着建出两三条「主线」（2026-12-23）
- 现象：新建空白作品第一次进剧情页，剧情线里出现两三条同名的空「主线」；多线没有主角，试玩和发布都被拦。
- 根因：主线由网页的 effect 补建。建线成功后 mutation 先回到空闲，列表的重取还没回来，这时 effect 再跑一次，又建一条。
- 对策：主线改为服务端在新建作品的事务里建好，网页不再补建；迁移 0058 清掉多出来的空线。凡是「首次打开时自动补数据」的写入放服务端的创建事务，不放在页面 effect 里。

#### P-144 · 拍的视频生成好了，试玩里不播（2026-12-23）
- 现象：分镜页写着「播这一拍最新生成好的视频」，视频也显示已完成，试玩和发布里却没有画面。
- 根因：播放数据只取已采纳的视频，采纳的按钮在任务队列里，分镜页没有说；没有视频的拍也不显示首帧，与编辑页的说明不符。
- 对策：拍的视频生成成功时在同一个事务里自动采纳；没有视频的拍带 `frameUrl`，播放器显示首帧（ADR-094）。

#### P-145 · 侧滑面板刚打开时，输入框里打的第一个字会丢（2026-12-23）
- 现象：分支图「添加分镜」面板打开后输入标题，第一个字（中文输入法是第一次上屏的词）不见了，后面的正常。
- 根因：`SideSheet` 用 `onInputCapture` 记「有改动」。React 把捕获和冒泡挂成两个原生监听，捕获阶段里的 `setState` 在两者之间就重渲染提交了，受控输入框还是旧值，DOM 被写回空；轮到冒泡时值没有变化，`onChange` 不触发。只有第一次会从 false 变 true，所以只丢第一次。
- 对策：改在冒泡阶段记（`onChange`、`onInput`），和输入框自己的 `onChange` 同一批更新。面板外层不要在捕获阶段改状态。

#### P-146 · 技能的文字变量取名 `images`，换了不带视觉的模型就永远是空的（2026-12-23）
- 现象：给「写视频提示词」加了一个变量 `images`（这一拍生成时会带哪些图），单测里好好的，真实调用里它永远是兜底文案。
- 根因：`LlmService.chatRequest` 把输入里的 `images` 当作给模型看的附图（`work.theme` 用）。模型不带视觉时，在 `buildMessages` 之前把它换成 `[]`；技能的 `variables()` 读到空数组，转成空串，落到兜底。
- 对策：技能输入里 `images` 这个名字只留给附图，文字变量换别的名字（这里叫 `sentImages`）。只调 `variables()` 的单测看不出这类问题，新增变量后要用真实模型跑一次，看发出去的消息。

#### P-147 · 并行各写一套的几次调用互相看不到，方向写得笼统时三套是同一套（2026-12-23）
- 现象：AI 主题的三个方向（正统、取色、反差）在两个模型上实测，三套都是深蓝底配暖黄主色、同一种纹理，名字也撞（「雨幕暖灯」出现两次）。撞名的被当成同一套去掉，创作者付了三次只看到两套。
- 根因：三次调用是并行的（P-93），谁也不知道别人写了什么。方向只写「稳重耐看」「大胆配色」，模型都会回到题材里最显眼的那组颜色。去重只看名字。
- 对策：方向要写到各自能做出不一样的东西（反差方案写明明暗与题材相反、主色取对比色）；撞名时后面那套带上方向的短名，不丢。把一次请求拆成并行几次时，给每一次的任务要互不重叠。方向的字里提到产物的键名（如 mode）时，模型容易把候选直接写在最外层，`jsonFields` 的说明里要写出完整的外层形状。
- 补充：写明外层形状后在 DeepSeek 上复测 12 次，外层都对；有 1 次失败是 `reason` 里引用词语时写了直双引号，整段解析不了。`work.theme`、`work.codexLabels` 之前漏了「字符串里不写直双引号」这一条，已补上，单测要求每个输出 JSON 的技能都有。

#### P-148 · 分段生成时后一段只拿到前一段的标题，写出来和前面对不上（2026-12-23）
- 现象：新建向导的结局重演了第 5 镜已经演过的情节（坏结局里又「独自登上第三层点灯」），或者和第 5 镜留下的悬念无关；故事里人物的口吻和关系对不上设定集。人物的外观描述写成了带姿势、地点和光线的一幕（「站在窗边，暖黄灯光映亮眼睛」），拿去出白底参考图时和图组模板打架。
- 根因：设计、前段、结局三段分开调用。传给后一段的只有前五镜的标题和设定的名字；`visualPrompt` 的说明只写了「画面描述」。
- 对策：`storyDigest` 把每镜的情节和对白交给结局段，`entityRoster` 把设定交给故事两段；`visualPrompt` 的说明写明只写固定的长相与穿着。拆段是为了控制单次的规模（P-93），拆开之后前一段的产物要完整地喂给后一段。
- 补充（同日，M3 复测）：结局段拿到前五镜的全部内容后，M3 的思考从约 4600 token 涨到 16000～17300，原来 16000 的上限正文一个字没写出来就被截断，整次向导白等四分钟。看它的思考，大半花在猜「选择卡到底在第几镜、第 5 镜是不是只对应其中一个选项」。对策三条：选择卡的说明写明「其后的分镜不论选哪个都会演到，情节要在每种选法下都说得通」；结局段写明选择发生在哪一镜、之后的分镜不论选哪个都一样；向导三段走流式（有心跳，不受 100 秒限制），上限统一放到 28000。写明之后 M3 的结局段思考降到约 8700 token、62 秒。给后一段的上下文变多时，推理型模型要重新量一次思考的长度。
- 补充（同日）：M3 有时把对白的 `text` 整句包在「」里（提示词里「对白/引用一律用中文引号」被读成了「对白要加引号」），字幕和配音会带上这对引号。提示词改成「直接写台词，不要用引号把整句包起来」，`bareLine` 在落库前再去一次。

#### P-149 · 视频一直静音播放，自带的声音没有人听到过，文档因此以为视频都无声（2026-12-28）
- 现象：ADR-058、ADR-026 都写着拍的视频无声，H3 的能力表也写着没有声音。实际 H3 出的片一直带声音，上传的视频也多半有音轨。
- 根因：为了能自动起播（P-49），播放器给每个 `<video>` 都写死静音，之后没有再打开，试玩里自然听不到。结论是听出来的，没有查过文件的音轨。
- 对策：静音起播，开始播以后再打开声音；浏览器不让出声时会把视频停掉，这时退回静音重播（`screens/game.tsx` 的 `applyVideoSound`）。模型有没有声音以产物的音轨为准（`ffprobe`），不以播放器里听到的为准。

#### P-150 · 平台标识压住标题画面左下角的探索度和入口（2026-12-31）
- 现象：网页播放页的 ActiWave 标识固定在左下角。标题画面的 menu、framed 版式在那里放探索度，poster 版式放「剧情回廊」入口，手机横屏和 1280×720 的窗口上都叠在一起；poster 上标识还盖住入口的一部分，点到标识就回了首页。
- 根因：标识由播放器外层统一定位，后来加的标题版式把内容放到了同一个角；试衣间和发布页预览都不带标识，截图里看不出来。
- 对策：标题画面的标识交给版式摆：menu、framed 排在右上角按钮左边（同一排弹性布局，不会重叠），poster 放左上角，panel 留在左下角；手机横屏宽度收到 112 px。试衣间加 `brand=1` 参数，改标题版式时带上它看。

#### P-151 · 折叠屏内屏右上角的摄像头挡住按钮，网页拿到的安全区是 0（2027-01-01）
- 现象：同事的折叠屏（说是小米 18 Fold，未确认）展开后玩导出的安卓 App，右上角的「继续游戏」、操作栏开关钮被前置摄像头挡住。截图换算成 863×611 的网页窗口，顶栏左右各 16 px、上边 14 px，正好是没有任何避让时的数。
- 根因：播放器一直用 `env(safe-area-inset-*)`，但值由手机自带的 WebView 给：要系统报了挖孔、WebView 又认得才有。这台手机上是 0，到底断在系统还是 WebView，没有真机查不到。
- 对策：不只靠 WebView。安卓壳直接读系统的窗口避让量，写进 `--aw-inset-*`，与 `env` 取大的；系统也没报挖孔时，全屏游戏让开状态栏原本的高度（ADR-103）。新写贴边的部件一律用 `layout.ts` 的 `safe`，单测拦住别处直接写 `env(safe-area-inset-*)`。试衣间加 `inset=上,右,下,左` 参数，假装有摄像头来看。

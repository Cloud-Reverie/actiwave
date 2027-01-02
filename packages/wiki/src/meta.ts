/**
 * 凌波 Wiki 的目录(ADR-094 第三批):分类、每篇的标题和一句话、名词的短解释。
 * 正文在 ./content,单独打包:名词小弹窗、小秘书的来源卡片只要这里的东西,不必带上全部正文。
 */

export const WIKI_CATEGORIES = [
  { key: "start", label: "上手步骤" },
  { key: "terms", label: "名词解释" },
  { key: "rules", label: "平台规则" },
  { key: "faq", label: "常见问题" },
] as const;
export type WikiCategory = (typeof WIKI_CATEGORIES)[number]["key"];

export interface WikiMeta {
  slug: string;
  category: WikiCategory;
  title: string;
  /** 一句话:搜索结果和页面描述用 */
  summary: string;
  /** 正文里没写、但人会这么问的说法 */
  keywords: string;
  /** 说明文字最后改动的日子(YYYY-MM-DD) */
  updated: string;
  /** 名词解释:短解释给小弹窗用;words 是页面上会出现的写法 */
  term?: { short: string; words: string[] };
}

const D = "2026-12-23";

export const WIKI_INDEX: readonly WikiMeta[] = [
  // ---------- 上手步骤 ----------
  {
    slug: "first-work", category: "start", title: "从一个灵感到一部能玩的作品", updated: D,
    summary: "写一句灵感，AI 配好人物、分镜和两个结局，再跟着「下一步」把画面补上、发布出去。",
    keywords: "新手 入门 示例作品 样例 怎么开始 第一部作品 从哪里开始 教程 流程 向导 空白作品 写好的故事 小说 导入 剧本 Word TXT",
  },
  {
    slug: "character-looks", category: "start", title: "给人物定长相", updated: D,
    summary: "先给每个人物定一张定妆照，后面每一拍的图里才像同一个人。",
    keywords: "角色 外貌 外观 立绘 形象 头像 参考图 定长相",
  },
  {
    slug: "first-frames", category: "start", title: "批量出首帧、挑图", updated: D,
    summary: "一次给所有缺画面的拍出图，每拍两张，不满意点一下就换。",
    keywords: "出图 生成图片 画图 配图 换图 重新生成 再出一轮 改画面 画风 一次多少拍",
  },
  {
    slug: "make-videos", category: "start", title: "让首帧动起来", updated: D,
    summary: "挑重要的几拍做视频，其余的拍玩家会看到首帧。",
    keywords: "视频 动画 动起来 生成视频 重做视频 换视频模型 清晰度 分辨率 时长 上传视频 自己的视频",
  },
  {
    slug: "playtest-and-edit", category: "start", title: "试玩和改剧情", updated: D,
    summary: "草稿随时能玩。玩到哪里不对，就回到剧情里改哪里。",
    keywords: "预览 测试 修改 台词 选项 分支 大纲 列表 画布 章节路线 路径表 加分镜 改台词",
  },
  {
    slug: "publish-work", category: "start", title: "发布给别人玩", updated: D,
    summary: "填好封面、简介和谁能看到就能发布，之后继续改草稿，玩家看到的不会变。",
    keywords: "上线 分享 链接 公开 作品广场 封面 简介 新版本 更新作品 朋友 标题画面 首页 主菜单 动态封面",
  },
  // ---------- 名词解释 ----------
  {
    slug: "shot-and-beat", category: "terms", title: "分镜和拍", updated: D,
    summary: "分镜是一小段剧情，拍是里面的一个画面。",
    keywords: "镜头 场次 一镜 第几拍 shot beat",
    term: { short: "一个分镜是一小段剧情，里面按先后分成几拍。一拍就是一个画面，加上这几秒里说的话。", words: ["分镜和拍", "分镜", "拍"] },
  },
  {
    slug: "first-frame", category: "terms", title: "首帧", updated: D,
    summary: "一拍开头的那张图，视频从这张图开始动。",
    keywords: "第一帧 开头的图 关键帧 尾帧",
    term: { short: "一拍开头的那张图。视频会从这张图开始动，所以先把它定好，再做视频更省点数。", words: ["首帧"] },
  },
  {
    slug: "character-anchor", category: "terms", title: "定妆照", updated: D,
    summary: "一个人物的标准长相，出图时都照着它画。",
    keywords: "参考图 锚定图 证件照 人物图",
    term: { short: "一个人物的标准长相。出首帧时会照着它画，同一个人在各拍里才会像同一个人。", words: ["定妆照"] },
  },
  {
    slug: "storyline-and-ending", category: "terms", title: "剧情线和结局", updated: D,
    summary: "剧情线把分镜按先后和分支连起来，走到结局，这一次就玩完了。",
    keywords: "主线 支线 分支图 章节 走向 剧情图",
    term: { short: "剧情线把分镜按先后和分支连起来。玩家的选择决定走哪一边，走到结局，这一次就玩完了。", words: ["剧情线和结局", "剧情线", "结局"] },
  },
  {
    slug: "choice-and-variable", category: "terms", title: "选择卡和变量", updated: D,
    summary: "选择卡让玩家做决定，变量记住他们选过什么。",
    keywords: "选项 抉择 好感度 信任 条件 数值 解锁 隐藏选项",
    term: { short: "选择卡是播到某一拍后弹出的选项。变量记住玩家选过什么，比如信任有多高，后面的剧情可以照着它变。", words: ["选择卡和变量", "选择卡", "变量"] },
  },
  {
    slug: "points-and-pools", category: "terms", title: "点数和额度池", updated: D,
    summary: "用 AI 写、画、做视频都花点数，点数放在几个额度池里。",
    keywords: "积分 余额 扣费 价格 美元 套餐 生成池 秘书池 预占 退回",
    term: { short: "用 AI 写故事、出图、做视频都花点数。点数分放在几个额度池里，每个池子能用在哪些地方不一样。", words: ["点数和额度池", "额度池", "点数"] },
  },
  {
    slug: "assistant", category: "terms", title: "小秘书", updated: D,
    summary: "一位 AI 助手，能查 Wiki 回答问题，也能读懂你的作品、帮你改。",
    keywords: "AI 助手 聊天 机器人 帮忙 帮我改 能做什么 人设 备忘 撤销 确认卡 快捷键",
    term: { short: "一位 AI 助手。平台怎么用，它会翻 Wiki 回答你；打开作品以后，它还能帮你看剧情、改内容，改动由你点头才生效。", words: ["小秘书"] },
  },
  // ---------- 平台规则 ----------
  {
    slug: "daily-points", category: "rules", title: "每天有多少点", updated: D,
    summary: "套餐会按期自动发点数，没用完的不攒到下一期。",
    keywords: "免费额度 每日 刷新 重置 什么时候发 发放时间 过期 累积 攒 还剩多少",
  },
  {
    slug: "model-costs", category: "rules", title: "各个模型大概花多少点", updated: D,
    summary: "出图、出视频现在的价格，和做完一部小作品大约要多少点。",
    keywords: "价格 收费 多少钱 费用 成本 便宜 省点数 一部作品 海螺 Seedance 视频多少点 图片多少点",
  },
  {
    slug: "upload-limits", category: "rules", title: "上传文件的大小和格式", updated: D,
    summary: "图片最大 10 MB，视频最大 80 MB，音频最大 20 MB。",
    keywords: "上传失败 传不上去 太大 能传多大 MB png jpg webp gif mp4 mp3 m4a ogg H.264 HEVC mov 音乐 素材",
  },
  {
    slug: "publish-and-offline", category: "rules", title: "发布和下线", updated: "2026-12-28",
    summary: "谁能看到、发布新版本以后玩家看到什么、怎么下线、怎么导出 Mac、Windows 和安卓应用。",
    keywords: "隐藏 撤下 私密 公开 有链接的人 版本 导出 App 安装包 Mac Windows 手机 iOS iPhone 安卓 apk 删除作品",
  },
  {
    slug: "remix-rules", category: "rules", title: "允许别人改编", updated: D,
    summary: "打开以后，别的创作者可以复制一份去改，会一直写明原作者。",
    keywords: "二创 复制 抄 版权 原作者 我要改编 授权",
  },
  // ---------- 常见问题 ----------
  {
    slug: "no-picture-in-playtest", category: "faq", title: "试玩时为什么没有画面", updated: D,
    summary: "最常见的原因是这一拍还没有首帧。",
    keywords: "黑屏 只有文字 看不到图 没图 没有视频 画面空白 不显示",
  },
  {
    slug: "short-of-points", category: "faq", title: "点数不够怎么办", updated: D,
    summary: "先做前几拍、换省点的模型，或者等下一期发点数。",
    keywords: "余额不足 没点了 用完了 充值 购买 额度不够",
  },
  {
    slug: "character-looks-different", category: "faq", title: "同一个人为什么长得不一样", updated: D,
    summary: "多半是出图时这个人物还没有定妆照。",
    keywords: "脸不一样 换脸 不像 一致性 人物变了 长相变了",
  },
  {
    slug: "story-not-connected", category: "faq", title: "试玩提示有地方没接好", updated: D,
    summary: "有分镜走不到、没有出路，或者条件写不通，照着提示逐处改就行。",
    keywords: "不能试玩 报错 没接完 走不到 死胡同 卡住 循环 校验",
  },
  {
    slug: "player-picks-chapter", category: "faq", title: "怎么让玩家自己选下一章", updated: "2026-12-24",
    summary: "在「剧情」的「章节路线」里把章接起来，玩家走完一章就能挑下一章去哪。",
    keywords: "章节路线 选路 航线 地图 自由探索 先去哪 顺序 特殊章节 隐藏章节 好感度 解锁 开启条件 第几章 选路页 走一遍 从某一章试玩 去过 错过",
  },
  {
    slug: "voice-and-music", category: "faq", title: "怎么加配音和背景音乐", updated: D,
    summary: "给人物选一个音色，台词就能配音；背景音乐在分镜里选一首自己上传的。",
    keywords: "声音 语音 朗读 旁白 音色 配乐 BGM 音效 没有声音 静音 翻纸声 关门声 视频原声 关掉原声 视频的声音",
  },
  {
    slug: "english-version", category: "faq", title: "怎么加英文版", updated: D,
    summary: "加上英文，让 AI 一次译完，校对好了再对玩家开放。",
    keywords: "翻译 多语言 外语 英语 译文 语言 字幕 国外",
  },
  {
    slug: "invite-code", category: "faq", title: "邀请码用不了", updated: D,
    summary: "先看看有没有输错，再找给你邀请码的人要一个新的。",
    keywords: "内测 开通创作者 注册 权限 无效",
  },
];

const BY_SLUG = new Map(WIKI_INDEX.map((m) => [m.slug, m]));
export const wikiMeta = (slug: string): WikiMeta | undefined => BY_SLUG.get(slug);
export const wikiHref = (slug: string): string => `/wiki/${slug}`;
export const categoryLabel = (key: WikiCategory): string => WIKI_CATEGORIES.find((c) => c.key === key)!.label;
export const articlesOf = (category: WikiCategory): WikiMeta[] => WIKI_INDEX.filter((m) => m.category === category);

/** 页面上的一个名词对应哪一篇名词解释 */
export function termOf(word: string): (WikiMeta & { term: NonNullable<WikiMeta["term"]> }) | undefined {
  const hit = WIKI_INDEX.find((m) => m.term?.words.includes(word));
  return hit as (WikiMeta & { term: NonNullable<WikiMeta["term"]> }) | undefined;
}

/** 按标题找文章(小秘书的回答里写的是标题) */
export const wikiByTitle = (title: string): WikiMeta | undefined => WIKI_INDEX.find((m) => m.title === title.trim());

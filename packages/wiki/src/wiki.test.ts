import { describe, expect, it } from "vitest";
import {
  articleText, liveView, NO_FACTS, searchWiki, termOf, WIKI_CATEGORIES, WIKI_INDEX, wikiArticle, wikiArticles, wikiMeta, type WikiFacts, type WikiInline,
} from "./index";
import { BODIES } from "./content";

const FACTS: WikiFacts = {
  signedIn: true,
  plan: { name: "内测", pools: [
    { name: "生成池", pointsMpt: 715_000, period: "daily", generate: true, assistant: false },
    { name: "秘书池", pointsMpt: 50_000, period: "daily", generate: false, assistant: true },
  ] },
  left: { generateMpt: 612_000, assistantMpt: 0, nextAt: null },
  frame: { model: "H3-Image", images: 2, mpt: 5_700 },
  videos: [{ model: "Seedance", resolution: "720p", seconds: 4, mpt: 60_600 }, { model: "海螺 H3", resolution: "768p", seconds: 4, mpt: 28_600 }],
  join: "code",
};

const inlines = (slug: string): WikiInline[] =>
  wikiArticle(slug)!.sections.flatMap((s) => s.blocks.flatMap((b) => (b.kind === "p" ? b.inline : b.kind === "ul" || b.kind === "ol" ? b.items.flat() : [])));

describe("Wiki 内容", () => {
  it("目录和正文一一对应,每一类都有内容", () => {
    expect(Object.keys(BODIES).sort()).toEqual(WIKI_INDEX.map((m) => m.slug).sort());
    expect(new Set(WIKI_INDEX.map((m) => m.title)).size).toBe(WIKI_INDEX.length);
    for (const c of WIKI_CATEGORIES) expect(WIKI_INDEX.some((m) => m.category === c.key)).toBe(true);
    for (const m of WIKI_INDEX) expect(m.category === "terms").toBe(m.term !== undefined);
  });

  it("每篇都能解析:开头有一段话,指向的文章、名词和页面都存在", () => {
    for (const a of wikiArticles()) {
      expect(a.sections[0]!.blocks[0]?.kind, a.slug).toBe("p");
      expect(a.sections.length, a.slug).toBeGreaterThan(1);
      for (const s of a.sections) expect(s.blocks.length, `${a.slug} ${s.title}`).toBeGreaterThan(0);
      for (const part of inlines(a.slug)) {
        if (part.kind === "term") expect(termOf(part.word), `${a.slug} [[${part.word}]]`).toBeDefined();
        if (part.kind === "link" && !part.to.startsWith("/")) expect(wikiMeta(part.to), `${a.slug} → ${part.to}`).toBeDefined();
        if (part.kind === "text") expect(part.text, a.slug).not.toMatch(/\*\*|\[\[|\]\(|::/);
      }
    }
  });
});

describe("会变的数字", () => {
  it("用现在的价格和套餐填,省点的模型拿来算整部作品", () => {
    expect(liveView("daily", FACTS).text.join("")).toContain("每天 715 点");
    expect(liveView("prices", FACTS).table!.rows[1]).toEqual(["一拍 4 秒的视频", "Seedance 720p", "60.6 点"]);
    const cards = liveView("budget", FACTS).cards!;
    expect(cards.map((c) => c.value)).toEqual(["102.6 点", "514.8 点"]);
    expect(cards[1]!.note).toContain("海螺 H3");
    expect(cards[1]!.note).toContain("一天发的点数就够");
    expect(articleText(wikiArticle("model-costs")!, FACTS)).toContain("一拍的首帧（2 张），H3-Image：约 5.7 点");
  });

  it("一天做不完就说要分几天;没登录也有话说", () => {
    const small: WikiFacts = { ...FACTS, plan: { name: "小", pools: [{ name: "生成池", pointsMpt: 200_000, period: "daily", generate: true, assistant: false }] } };
    expect(liveView("budget", small).cards![1]!.note).toContain("要分 3 天做");
    expect(liveView("daily", NO_FACTS).text[0]).toContain("登录以后");
    expect(liveView("prices", NO_FACTS).table).toBeUndefined();
    expect(liveView("daily", { ...FACTS, plan: null }).text[0]).toContain("还没有套餐");
  });
});

describe("搜索", () => {
  const first = (q: string) => searchWiki(q)[0]?.article.slug;
  it.each([
    ["试玩时为什么没有画面", "no-picture-in-playtest"],
    ["选了先拍下字条以后，为什么没有画面了？", "no-picture-in-playtest"],
    ["一拍视频要多少点", "model-costs"],
    ["做完一部作品大概要花多少点？", "model-costs"],
    ["每天送多少点", "daily-points"],
    ["点数不够了怎么办", "short-of-points"],
    ["同一个人长得不一样", "character-looks-different"],
    ["视频能传多大", "upload-limits"],
    ["mov 传不上去", "upload-limits"],
    ["作品能导出成手机 App 吗？", "publish-and-offline"],
    ["怎么发给朋友玩", "publish-work"],
    ["写好的故事能导入进来吗？", "first-work"],
    ["第一部作品从哪里开始？", "first-work"],
    ["什么是首帧", "first-frame"],
    ["邀请码无效", "invite-code"],
    ["别人能改我的作品吗 改编", "remix-rules"],
    ["怎么换视频模型", "make-videos"],
    ["变量是干什么的", "choice-and-variable"],
    ["小秘书能做什么", "assistant"],
    ["怎么配音", "voice-and-music"],
    ["背景音乐怎么加", "voice-and-music"],
    ["怎么加音效", "voice-and-music"],
    ["怎么关掉视频的声音", "voice-and-music"],
    ["怎么加英文翻译", "english-version"],
  ])("「%s」先给 %s", (q, slug) => {
    expect(first(q)).toBe(slug);
  });

  it("和 Wiki 无关的问题不硬凑", () => {
    for (const q of ["今天天气怎么样", "帮我写一首诗", "哪家餐厅好吃", "??", ""]) expect(searchWiki(q).map((h) => h.article.slug)).toEqual([]);
  });

  it("结果带最对得上的一节和一小段原文", () => {
    const hit = searchWiki("视频传不上去")[0]!;
    expect(hit.section).toBe("视频传不上去");
    expect(hit.snippet).toContain("MOV");
  });
});

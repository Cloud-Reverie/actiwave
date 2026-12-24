import { describe, expect, it } from "vitest";
import type { Chapter, Graph } from "@actiwave/dsl";
import {
  chapterBands,
  chapterFocusBox,
  chapterChips,
  chapterColor,
  chapterOrdinal,
  chapterArtSummary,
  chapterSummary,
  coverFrames,
  conditionText,
  effectText,
  dimmedNodes,
  quoteVoiceStatus,
  speakersWithoutFallback,
  isBackward,
  listSections,
  looseNodes,
  moveItem,
  newChapterId,
  nodeChapters,
  unassignedReachable,
} from "./chapter-view";

const chapters: Chapter[] = [
  { id: "ch_a", title: "灯市" },
  { id: "ch_b", title: "胡商宅", recap: { event: "认出了写信的人", quotes: [{ speaker: "su", text: "来了", voice: { asset: { assetId: "v" }, text: "来了" } }, { speaker: "su", text: "散了", voice: { asset: { assetId: "w" }, text: "旧台词" } }] } },
];
const graph: Graph = {
  nodes: [
    { id: "n0", kind: "start" },
    { id: "n1", kind: "shot", shot: "s1" },
    { id: "n2", kind: "shot", shot: "s2" },
    { id: "n3", kind: "shot", shot: "s3" },
    { id: "n4", kind: "ending", shot: "s4" },
  ],
  edges: [],
};
const shotChapter: Record<string, string> = { s1: "ch_a", s2: "ch_b", s3: "ch_gone", s4: "ch_b" };
const assign = nodeChapters(graph, (s) => shotChapter[s], chapters);

describe("章节视图（ADR-064 E2）", () => {
  it("节点归章：有效章给序号，没分章或指向已删的章为 null，开始节点不计", () => {
    expect([...assign.entries()]).toEqual([
      ["n1", { id: "ch_a", index: 0 }],
      ["n2", { id: "ch_b", index: 1 }],
      ["n3", null],
      ["n4", { id: "ch_b", index: 1 }],
    ]);
  });

  it("只看本章：全部不淡化；选某章淡化其余与开始节点；未分章只留没分章的", () => {
    expect(dimmedNodes(graph, assign, "all").size).toBe(0);
    expect([...dimmedNodes(graph, assign, "ch_b")].sort()).toEqual(["n0", "n1", "n3"]);
    expect([...dimmedNodes(graph, assign, "loose")].sort()).toEqual(["n0", "n1", "n2", "n4"]);
  });

  it("筛选标签：全部、各章（带本线幕数与章色）、本线有未分章时才出现未分章", () => {
    expect(chapterChips(chapters, assign)).toEqual([
      { id: "all", label: "全部", color: "var(--ink-faint)", count: 4 },
      { id: "ch_a", label: "第一章 灯市", color: chapterColor(0), count: 1 },
      { id: "ch_b", label: "第二章 胡商宅", color: chapterColor(1), count: 2 },
      { id: "loose", label: "未分章 1", color: "var(--chapter-loose)", count: 1 },
    ]);
    const none = nodeChapters(graph, () => "ch_a", chapters);
    expect(chapterChips(chapters, none).map((c) => c.id)).toEqual(["all", "ch_a", "ch_b"]);
  });

  it("列表分节：按章排，走不到的排在本章最后；空的章只在单独看它时出现", () => {
    const node = (id: string) => graph.nodes.find((n) => n.id === id) as never;
    const order = { reached: [node("n4"), node("n3")], loose: [node("n2")] };
    const rows = (filter: string, list = chapters) => listSections(order, list, assign, filter, (_i, t) => t).map((s) => [s.title, s.rows.map((n) => n.id).join(" ")]);
    expect(rows("all")).toEqual([["胡商宅", "n4 n2"], ["未分章", "n3"]]);
    expect(rows("ch_a")).toEqual([["灯市", ""]]);
    expect(rows("all", [])).toEqual([["全部分镜", "n4 n3 n2"]]);
    expect([...listSections(order, chapters, assign, "all")[0]!.loose]).toEqual(["n2"]);
  });

  it("章节色带：本章节点外接框加留白，按章序；本线没有节点的章不画", () => {
    const nodes = [
      { id: "n1", position: { x: 0, y: 0 } },
      { id: "n2", position: { x: 300, y: -100 } },
      { id: "n4", position: { x: 500, y: 100 } },
      { id: "n3", position: { x: 900, y: 0 } },
    ];
    const bands = chapterBands(nodes, assign, chapters, { w: 160, h: 100 }, { x: 10, top: 30, bottom: 10 });
    expect(bands).toEqual([
      { id: "ch_a", index: 0, label: "第一章 灯市", color: chapterColor(0), x: -10, y: -30, w: 180, h: 140 },
      { id: "ch_b", index: 1, label: "第二章 胡商宅", color: chapterColor(1), x: 290, y: -130, w: 380, h: 340 },
    ]);
  });

  it("倒叙：目标章比出发章靠前才算；有一端没分章不算", () => {
    expect(isBackward(assign, "n2", "n1")).toBe(true);
    expect(isBackward(assign, "n1", "n2")).toBe(false);
    expect(isBackward(assign, "n2", "n4")).toBe(false);
    expect(isBackward(assign, "n3", "n1")).toBe(false);
  });

  it("未分章节点只在有章节时列出", () => {
    expect(looseNodes(chapters, assign)).toEqual(["n3"]);
    expect(looseNodes([], assign)).toEqual([]);
  });

  it("章节面板统计：幕数按全作品算；配音只算台词没改过的", () => {
    const shots = [{ chapter: "ch_b" }, { chapter: "ch_b" }, { chapter: "ch_a" }, {}];
    expect(chapterSummary(chapters[0]!, shots)).toBe("1 幕 · 还没写结算");
    expect(chapterSummary(chapters[1]!, shots)).toBe("2 幕 · 结算 2 条评语，配音 1/2");
  });

  it("卷首图与画卷背景（E7）：状态一句话；取首帧只列归本章、已有首帧的分镜", () => {
    expect(chapterArtSummary({})).toBe("卷首图用第一幕首帧 · 背景跟剧情线");
    expect(chapterArtSummary({ cover: { assetId: "a" }, backdrop: { landscape: { assetId: "w" } } })).toBe("卷首图已设 · 背景只有横版");
    expect(chapterArtSummary({ backdrop: { landscape: { assetId: "w" }, portrait: { assetId: "t" } } })).toBe("卷首图用第一幕首帧 · 背景横竖两版");
    const frames = coverFrames("c1", [
      { id: "a", chapter: "c1", thumbUrl: "/a.webp", thumbAsset: "fa" },
      { id: "b", chapter: "c1", thumbUrl: null },
      { id: "c", chapter: "c2", thumbUrl: "/c.webp", thumbAsset: "fc" },
      { id: "d", chapter: "c1", thumbUrl: "/d.webp", thumbAsset: "fd" },
    ]);
    expect(frames.map((f) => [f.id, f.thumbAsset])).toEqual([["a", "fa"], ["d", "fd"]]);
  });

  it("章序中文写法、新 id 不重复、移动排序", () => {
    expect([1, 2, 10, 11, 20, 21, 30].map(chapterOrdinal)).toEqual(["第一章", "第二章", "第十章", "第十一章", "第二十章", "第二十一章", "第三十章"]);
    const seq = [0.5, 0.5, 0.25];
    const first = newChapterId(new Set(), () => 0.5);
    expect(first).toMatch(/^ch_[0-9a-z]{6}$/);
    expect(newChapterId(new Set([first]), () => seq.shift()!)).not.toBe(first);
    expect(moveItem(["a", "b", "c"], 0, 2)).toEqual(["b", "c", "a"]);
    expect(moveItem(["a", "b", "c"], 2, 0)).toEqual(["c", "a", "b"]);
    expect(moveItem(["a", "b"], 0, 5)).toEqual(["a", "b"]);
  });

  it("发布前检查：走得到又没分章的才列出（选项跳转也算走得到）；没有章节时为空", () => {
    const g: Graph = {
      nodes: [
        { id: "n0", kind: "start" },
        { id: "n1", kind: "shot", shot: "s1" },
        { id: "nx", kind: "shot", shot: "sx" },
        { id: "nl", kind: "shot", shot: "sl" },
        { id: "n4", kind: "ending", shot: "s4" },
      ],
      edges: [
        { from: "n0", to: "n1" },
        { from: "n1", to: "n4" },
        { from: "nx", to: "n4" },
      ],
    };
    const shots = [{ id: "s1", title: "开场", chapter: "ch_a" }, { id: "sx", title: "追人" }, { id: "sl", title: "孤岛" }, { id: "s4", title: "灯散", chapter: "ch_gone" }];
    expect(unassignedReachable(g, shots, [], chapters)).toEqual([{ nodeId: "n4", shotId: "s4", title: "灯散" }]);
    expect(unassignedReachable(g, shots, [{ fromShot: "s1", toShot: "sx" }], chapters).map((x) => x.title)).toEqual(["追人", "灯散"]);
    expect(unassignedReachable(g, shots, [], chapters, new Map([["s1", ["sx"]]])).map((x) => x.title)).toEqual(["追人", "灯散"]);
    expect(unassignedReachable(g, shots, [], [])).toEqual([]);
  });

  it("变量效果的读法", () => {
    const name = (id: string) => (id === "su" ? "苏小小" : undefined);
    expect(effectText({ key: "trust", entity: "su", op: "add", value: 2 }, name)).toBe("苏小小.trust +2");
    expect(effectText({ key: "clues", op: "add", value: -1 })).toBe("clues -1");
    expect(effectText({ key: "met", op: "set", value: true })).toBe("met = true");
  });

  it("条件读法：单条件、实体变量、且或非组合（嵌套加括号）；实体变量显示设定集名字", () => {
    expect(conditionText({ var: "trust", op: "gte", value: 1 })).toBe("trust ≥ 1");
    expect(conditionText({ var: "met", entity: "su", op: "eq", value: true })).toBe("su.met = true");
    expect(conditionText({ all: [{ var: "a", op: "gt", value: 0 }, { any: [{ var: "b", op: "eq", value: "x" }, { not: { var: "c", op: "lt", value: 2 } }] }] })).toBe(
      "a > 0 且 （b = x 或 非（c < 2））",
    );
    // 实体变量按设定集名字读;查不到名字的按 id
    const names = (id: string): string | undefined => (id === "su" ? "苏小小" : undefined);
    expect(conditionText({ var: "met", entity: "su", op: "eq", value: true }, names)).toBe("苏小小.met = true");
    expect(conditionText({ all: [{ var: "met", entity: "su", op: "eq", value: true }, { var: "trust", entity: "ghost", op: "gte", value: 2 }] }, names)).toBe(
      "苏小小.met = true 且 ghost.trust ≥ 2",
    );
    // 「去过某章」写章名;章删掉了按 id
    const chapters = [{ id: "ch_wreck", title: "瓦尼科罗沉船" }];
    expect(conditionText({ any: [{ visited: "ch_wreck", value: true }, { visited: "ch_gone", value: false }] }, names, chapters)).toBe("去过「瓦尼科罗沉船」 或 没去过「ch_gone」");
  });

  it("评语配音状态与兜底提醒：只有带条件评语的说话人要补一条不带条件的", () => {
    const voice = (text: string) => ({ asset: { assetId: "v" }, text });
    expect(quoteVoiceStatus({ speaker: "su", text: "来了", voice: voice("来了") })).toBe("done");
    expect(quoteVoiceStatus({ speaker: "su", text: "来了", voice: voice("旧的") })).toBe("stale");
    expect(quoteVoiceStatus({ speaker: "su", text: "来了" })).toBe("none");
    const cond = { var: "trust", op: "gte" as const, value: 1 };
    expect(
      speakersWithoutFallback({
        event: "完成",
        quotes: [
          { speaker: "su", text: "a", condition: cond },
          { speaker: "li", text: "b", condition: cond },
          { speaker: "su", text: "c" },
          { speaker: "wu", text: "d", condition: cond },
        ],
      }),
    ).toEqual(["li", "wu"]);
  });
});

describe("只看本章：定位范围 chapterFocusBox", () => {
  const nodes = [
    { id: "a", position: { x: 0, y: 0 } },
    { id: "b", position: { x: 300, y: 120 } },
    { id: "c", position: { x: 600, y: 0 } },
    { id: "d", position: { x: 900, y: 0 } },
    { id: "s", position: { x: -200, y: 0 } },
  ];
  const assign = new Map<string, { id: string; index: number } | null>([
    ["a", { id: "c1", index: 0 }],
    ["b", { id: "c1", index: 0 }],
    ["c", { id: "c2", index: 1 }],
    ["d", null],
  ]);
  const box = { w: 160, h: 100 };
  const pad = { x: 10, top: 30, bottom: 10 };

  it("一章：本章节点的外接框加色带留白，与色带一致", () => {
    expect(chapterFocusBox(nodes, assign, "c1", box, pad)).toEqual({ x: -10, y: -30, w: 480, h: 260 });
    const band = chapterBands(nodes, assign, [{ id: "c1", title: "一" }, { id: "c2", title: "二" }] as never, box, pad)[0]!;
    expect(chapterFocusBox(nodes, assign, "c1", box, pad)).toEqual({ x: band.x, y: band.y, w: band.w, h: band.h });
  });

  it("未分章：只框没分章的节点，开始节点不算", () => {
    expect(chapterFocusBox(nodes, assign, "loose", box, pad)).toEqual({ x: 890, y: -30, w: 180, h: 140 });
  });

  it("全部、或本线没有这一章：不定位", () => {
    expect(chapterFocusBox(nodes, assign, "all", box, pad)).toBeNull();
    expect(chapterFocusBox(nodes, assign, "c9", box, pad)).toBeNull();
  });
});

import { describe, expect, it } from "vitest";
import { Beat, ChoiceCard, VariableDecl, withContentIds } from "@actiwave/dsl";
import { analyzePaths, type PlayBundle, type PlayShot } from "@actiwave/runtime-core";
import { candidateLines, chapterScenes, chapterText, choicesToEnding, clip, echoSpeakers, endingLines, endingText, entitySnippets, keyChoiceCandidates, otherEndingsText, recapSpeakers, shotStages, unsureChapters, variableLines } from "./drafts.context";

const shot = (id: string, title: string, beats: unknown[], choices: unknown[] = [], extra: Partial<PlayShot> = {}): PlayShot => ({
  id,
  title,
  beats: (withContentIds({ beats: beats.map((b, i) => ({ id: `b${i}`, ...(b as object) })) }).beats as unknown[]).map((b) => Beat.parse(b)),
  choices: choices.map((c) => ChoiceCard.parse(c)),
  effects: [],
  ...extra,
});

/** 点灯(两个选项不影响去向)→ 甲板(留下 → 同行,沉默 → 离开) */
const bundle = (): PlayBundle => ({
  schemaVersion: 1,
  meta: { title: "鹦鹉螺号" },
  variables: [VariableDecl.parse({ key: "trust", type: "number", initial: 0 })],
  codex: [
    { id: "ent_nemo", name: "尼摩", type: "character", player: { visible: true, announce: true, aliases: ["船长"] } },
    { id: "ent_deck", name: "甲板", type: "scene" },
  ],
  storylines: [
    {
      id: "main",
      title: "主线",
      graph: {
        nodes: [
          { id: "n_start", kind: "start" },
          { id: "n_lamp", kind: "shot", shot: "lamp" },
          { id: "n_deck", kind: "shot", shot: "deck" },
          { id: "n_with", kind: "ending", shot: "with" },
          { id: "n_away", kind: "ending", shot: "away" },
        ],
        edges: [
          { from: "n_start", to: "n_lamp" },
          { from: "n_lamp", to: "n_deck" },
          { from: "n_deck", to: "n_with", guard: { var: "trust", op: "gte", value: 1 } },
          { from: "n_deck", to: "n_away" },
        ],
      },
    },
  ],
  shots: {
    lamp: shot("lamp", "舱内点灯", [{ id: "b0", description: "舱内昏暗" }], [
      { id: "c0", anchorBeat: "b0", narration: "要点灯吗", options: [{ id: "o1", label: "点灯" }, { id: "o2", label: "不点" }] },
    ]),
    deck: shot(
      "deck",
      "甲板夜谈",
      [
        { id: "b1", description: "@ent_nemo 站在 @甲板 上", dialogue: [{ id: "line_t1", speaker: "尼摩", text: "你愿意留下吗?" }] },
        { id: "b2", description: "海浪拍打船身" },
        { id: "b3", description: "船长的烟斗熄了" },
      ],
      [
        {
          id: "c1",
          anchorBeat: "b1",
          narration: "尼摩在等你的回答",
          options: [
            { id: "stay", label: "留下", effects: [{ key: "trust", op: "add", value: 1 }] },
            { id: "quiet", label: "沉默" },
          ],
        },
      ],
    ),
    with: shot("with", "同行", [{ description: "和 @尼摩 一起下潜" }], [], { summary: "你留在了船上" }),
    away: shot("away", "离开", [{ description: "独自上岸" }]),
  },
});

describe("clip", () => {
  it("按字截断并去首尾空白(不把代理对切成半个)", () => {
    expect(clip("  灯楼守夜人  ", 3)).toBe("灯楼守");
    expect(clip("😀😀😀", 2)).toBe("😀😀");
    expect(clip(undefined, 5)).toBe("");
  });
});

describe("entitySnippets", () => {
  it("@ 引用、名字、别称、说话人都算出场;@ 记号换成实体名,带分镜标题", () => {
    const out = entitySnippets(bundle(), { slug: "ent_nemo", name: "尼摩", aliases: ["船长"] });
    expect(out).toEqual(["「甲板夜谈」尼摩 站在 甲板 上 尼摩:你愿意留下吗?", "「甲板夜谈」船长的烟斗熄了", "「同行」和 尼摩 一起下潜"]);
  });

  it("没出场的实体没有片段;max 与 each 限制段数与每段长度", () => {
    expect(entitySnippets(bundle(), { slug: "ent_x", name: "鹦鹉" })).toEqual([]);
    const out = entitySnippets(bundle(), { slug: "ent_nemo", name: "尼摩", aliases: ["船长"] }, { max: 1, each: 8 });
    expect(out).toEqual(["「甲板夜谈」尼摩 站在 甲板"]);
  });

  it("图鉴条目的片段标出在故事里的位置:结局分镜标结局,其余按从起点走到它要几步分前中后段", () => {
    const b = bundle();
    expect([...shotStages(b)]).toEqual([["lamp", "前段"], ["deck", "后段"], ["with", "结局"], ["away", "结局"]]);
    const out = entitySnippets(b, { slug: "ent_nemo", name: "尼摩", aliases: ["船长"] }, { stage: true });
    expect(out).toEqual(["〔后段〕「甲板夜谈」尼摩 站在 甲板 上 尼摩:你愿意留下吗?", "〔后段〕「甲板夜谈」船长的烟斗熄了", "〔结局〕「同行」和 尼摩 一起下潜"]);
  });

  it("位置按图上的连线算,不按节点在数组里的先后;几条线都有的取最靠前的;从起点走不到的不标", () => {
    const b = bundle();
    const line = b.storylines[0]!;
    // 中间插两镜,把甲板推到第四步:点灯 → 夹层 → 走廊 → 甲板;节点故意倒着放
    line.graph.nodes = [
      { id: "n_deck", kind: "shot", shot: "deck" },
      { id: "n_hall", kind: "shot", shot: "hall" },
      { id: "n_mid", kind: "shot", shot: "mid" },
      { id: "n_lamp", kind: "shot", shot: "lamp" },
      { id: "n_start", kind: "start" },
      { id: "n_lost", kind: "shot", shot: "lost" },
      { id: "n_with", kind: "ending", shot: "with" },
    ];
    line.graph.edges = [
      { from: "n_start", to: "n_lamp" },
      { from: "n_lamp", to: "n_mid" },
      { from: "n_mid", to: "n_hall" },
      { from: "n_hall", to: "n_deck" },
      { from: "n_deck", to: "n_with" },
    ];
    // 另一条线一开场就是甲板
    b.storylines.push({ id: "side", title: "支线", graph: { nodes: [{ id: "m_start", kind: "start" }, { id: "m_deck", kind: "shot", shot: "deck" }], edges: [{ from: "m_start", to: "m_deck" }] } });
    const stages = shotStages(b);
    expect(stages.get("lamp")).toBe("前段");
    expect(stages.get("mid")).toBe("前段");
    expect(stages.get("hall")).toBe("中段");
    expect(stages.get("deck")).toBe("前段");
    expect(stages.get("with")).toBe("结局");
    expect(stages.has("lost")).toBe(false);
  });
});

describe("keyChoiceCandidates", () => {
  const b = bundle();
  const paths = analyzePaths(b).optionReach;

  it("走到本结局的选法经过的选择卡都是候选;与其他结局选法不同的排前面", () => {
    const out = keyChoiceCandidates(b, paths, "with");
    expect(out.map((c) => [c.shot, c.divergent])).toEqual([
      ["deck", true],
      ["lamp", false],
    ]);
    expect(out[0]!.here).toEqual(["留下"]);
    expect(out[0]!.elsewhere).toEqual([{ label: "沉默", endings: ["离开"] }]);
    expect(candidateLines(out)).toBe(
      "deck|甲板夜谈|走到本结局时选「留下」;走到其他结局时选「沉默」(→《离开》)\nlamp|舱内点灯|走到本结局时选「点灯」「不点」;其他结局也这么选",
    );
  });

  it("剧情流过滤:结局不在这条流里时没有候选;limit 截断", () => {
    expect(endingLines(b, "with")).toEqual(["main"]);
    expect(endingLines(b, "deck")).toEqual([]);
    expect(keyChoiceCandidates(b, paths, "with", { storyline: "side" })).toEqual([]);
    expect(keyChoiceCandidates(b, paths, "with", { limit: 1 }).map((c) => c.shot)).toEqual(["deck"]);
  });
});

describe("结局文字", () => {
  it("本结局带标题、简介与内容;其他结局列标题与简介,不含自己", () => {
    expect(endingText(bundle(), "with")).toBe("标题:同行\n简介:你留在了船上\n内容:和 尼摩 一起下潜");
    expect(otherEndingsText(bundle(), "with")).toBe("- 离开");
    expect(otherEndingsText(bundle(), "away")).toBe("- 同行:你留在了船上");
  });
});

describe("回响上下文(C7)", () => {
  it("说话人:本线主角第一,结局里出场的其次,剧情里没出现的不列;每人带设定与片段", () => {
    const b = bundle();
    b.selection = { prompt: "", candidates: [{ storylineId: "main", character: "ent_aro", name: "阿龙纳斯", intro: "" }] };
    const out = echoSpeakers(b, "with", [
      { slug: "ent_ned", name: "尼德", profile: "鱼叉手" },
      { slug: "ent_nemo", name: "尼摩", profile: "鹦鹉螺号船长", aliases: ["船长"] },
      { slug: "ent_aro", name: "阿龙纳斯", profile: "博物学家" },
    ]);
    expect(out.map((s) => s.slug)).toEqual(["ent_aro", "ent_nemo"]);
    expect(out[0]!.line).toBe("ent_aro|阿龙纳斯(本线主角,即玩家)|设定:博物学家|片段:(剧情里没出场)");
    expect(out[1]!.line).toContain("ent_nemo|尼摩|设定:鹦鹉螺号船长|片段:「甲板夜谈」尼摩 站在 甲板 上");
    expect(out[1]!.snippets).toBe(3);
    expect(echoSpeakers(b, "with", [{ slug: "ent_nemo", name: "尼摩" }], { max: 0 })).toEqual([]);
  });

  it("走到本结局的选法一行一处", () => {
    const b = bundle();
    expect(choicesToEnding(keyChoiceCandidates(b, analyzePaths(b).optionReach, "with"))).toBe("「甲板夜谈」选了「留下」\n「舱内点灯」选了「点灯」或「不点」");
  });
});

describe("章节路线(ADR-097):写给一章的文字每种来路都要说得通", () => {
  /** 点灯 → 甲板、海沟(先后随便)→ 同行;一章一幕 */
  const routed = (on: boolean): PlayBundle => {
    const b = bundle();
    const line = b.storylines[0]!;
    const chapterOf: Record<string, string> = { lamp: "ch_lamp", deck: "ch_deck", trench: "ch_trench", with: "ch_end" };
    const shots = { ...b.shots, trench: shot("trench", "海沟", [{ id: "b0", description: "漆黑" }]) };
    const names = [["ch_lamp", "启程"], ["ch_deck", "甲板"], ["ch_trench", "海沟"], ["ch_end", "同行"]] as const;
    return {
      ...b,
      chapters: names.map(([id, title]) => ({ id, title })),
      shots: Object.fromEntries(Object.entries(shots).map(([id, s]) => [id, { ...s, ...(chapterOf[id] ? { chapter: chapterOf[id] } : {}) }])),
      storylines: [{
        ...line,
        graph: { nodes: [...line.graph.nodes, { id: "n_trench", kind: "shot", shot: "trench" }], edges: [{ from: "n_start", to: "n_lamp" }] },
        ...(on ? { route: { stops: names.map(([chapter]) => ({ chapter })), links: [["ch_lamp", "ch_deck"], ["ch_lamp", "ch_trench"], ["ch_deck", "ch_end"], ["ch_trench", "ch_end"]].map(([from, to]) => ({ from: from!, to: to! })) } } : {}),
      }],
    };
  };

  it("没有路线时写第几章;有路线时不写第几章,写可能从哪几章过来、哪些不一定去过、条件怎么写", () => {
    expect(chapterText(routed(false), "ch_trench")).toBe("第 3 章「海沟」");
    const text = chapterText(routed(true), "ch_trench");
    expect(text).not.toContain("第 3 章");
    expect(text).toContain("玩家可能刚从「启程」「甲板」中的一章过来");
    expect(text).toContain("「甲板」可能去过,也可能没去过");
    expect(text).toContain("「甲板」=ch_deck");
    expect(chapterText(routed(true), "ch_lamp")).not.toContain("过来");
  });

  it("回响:走到这个结局时不一定去过的章写明;没有路线、没分章的结局不写", () => {
    expect(unsureChapters(routed(true), "with")).toContain("「甲板」「海沟」这几章玩家可能去过,也可能没去过");
    expect(unsureChapters(routed(false), "with")).toBe("");
    expect(unsureChapters(routed(true), "away")).toBe("");
  });
});

describe("章节结算上下文(ADR-064 E3)", () => {
  /** 点灯、甲板归第一章,两个结局归第二章;多一个本章没改过的变量 */
  const chaptered = (): PlayBundle => {
    const b = bundle();
    b.variables.push(VariableDecl.parse({ key: "met", entity: "ent_nemo", type: "boolean", initial: false, description: "见过船长" }));
    b.shots.lamp!.chapter = "ch_a";
    b.shots.deck!.chapter = "ch_a";
    b.shots.with!.chapter = "ch_b";
    b.shots.away!.chapter = "ch_b";
    return b;
  };
  const characters = [
    { slug: "ent_nemo", name: "尼摩", profile: "船长", aliases: ["船长"] },
    { slug: "ent_ned", name: "尼德", profile: "鱼叉手" },
  ];

  it("本章各幕按阅读顺序,一行一幕:标题、内容、选项与它改的变量", () => {
    const out = chapterScenes(chaptered(), "ch_a");
    expect(out).toHaveLength(2);
    expect(out[0]).toBe("舱内点灯|内容:舱内昏暗|选项:「点灯」 / 「不点」");
    expect(out[1]).toContain("甲板夜谈|内容:尼摩 站在 甲板 上 尼摩:你愿意留下吗?");
    expect(out[1]).toContain("选项:「留下」(trust+1) / 「沉默」");
    expect(chapterScenes(chaptered(), "ch_b")[0]).toBe("同行|简介:你留在了船上|内容:和 尼摩 一起下潜");
    expect(chapterScenes(chaptered(), "ch_none")).toEqual([]);
  });

  it("变量一行一个,本章改过的排前面并标出;实体变量带实体列", () => {
    expect(variableLines(chaptered(), "ch_a").split("\n")).toEqual(["trust|-|number|0|-|-|本章改过", "met|ent_nemo|boolean|false|-|见过船长|-"]);
    expect(variableLines(chaptered(), "ch_b").split("\n")[0]).toBe("trust|-|number|0|-|-|-");
  });

  it("说话人:本章出场的人物按段数,主角排最后并标出;本章没人出场时退回全作品", () => {
    const b = chaptered();
    b.selection = { candidates: [{ storylineId: "main", character: "ent_nemo" }] } as PlayBundle["selection"];
    b.shots.lamp!.beats[0]!.dialogue = [{ speaker: "尼德", text: "这船不对劲" }];
    const out = recapSpeakers(b, "ch_a", characters);
    expect(out.map((s) => s.slug)).toEqual(["ent_ned", "ent_nemo"]);
    expect(out[1]!.line).toContain("尼摩(某条线的主角,即玩家;尽量不让他说)");
    expect(out[0]!.line).toBe("ent_ned|尼德|设定:鱼叉手|片段:「舱内点灯」舱内昏暗 尼德:这船不对劲");
    const bare = chaptered();
    bare.shots.with!.beats[0]!.description = "海面平静";
    expect(recapSpeakers(bare, "ch_b", characters).map((s) => s.slug)).toEqual(["ent_nemo"]);
  });
});

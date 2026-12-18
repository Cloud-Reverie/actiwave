import { describe, expect, it } from "vitest";
import { EntityCard } from "@actiwave/dsl";
import { beatAnnouncements, beatNameCard, codexMatcher, codexNewIds, codexState, endingEchoes, playEntityPlayer } from "./codex";
import type { BundleBeat as Beat, PlayBundle, PlayEntity } from "./engine";

const beat = (id: string, description: string, dialogue: Beat["dialogue"] = [], extra: Partial<Beat> = {}): Beat => ({
  id, durationMs: 1000, description, shotSize: "中景", cameraMove: "固定", lighting: "", dialogue, sfx: "", ...extra,
});
const ent = (id: string, name: string, type: PlayEntity["type"], player: PlayEntity["player"] = { visible: true, announce: true }): PlayEntity => ({ id, name, type, player });

/** 一幕三拍：在场（描述 @、开口说话）、台词提到、旁白提到；第 2 拍后锚一张选择卡，提问里提到词条 */
function bundle(codex: PlayEntity[]): PlayBundle {
  return {
    schemaVersion: 1,
    meta: { title: "测试" },
    variables: [],
    codex,
    storylines: [{ id: "main", graph: { nodes: [{ id: "n0", kind: "start" }, { id: "n1", kind: "ending", shot: "s1" }], edges: [{ from: "n0", to: "n1" }] } }],
    shots: {
      s1: {
        id: "s1",
        beats: [
          beat("b0", "@宫门 外，@林照 等在灯下", [{ speaker: "苏绾", text: "那块玉佩，你还留着吗？" }]),
          beat("b1", "灯市", [{ speaker: "旁白", text: "人人都说上元夜会遇见 @Nemo。" }]),
          beat("b2", "远处传来林大人的笑声，灯楼亮了。"),
        ],
        choices: [{ id: "c1", anchorBeat: "b1", narration: "要不要去灯楼？", options: [{ id: "o1", label: "去", effects: [] }, { id: "o2", label: "不去", effects: [] }] }],
        effects: [],
      },
    },
  };
}

const CODEX = [
  ent("lin", "林照", "character", { visible: true, announce: true, aliases: ["林大人"] }),
  ent("su", "苏绾", "character"),
  ent("jade", "玉佩", "item"),
  ent("gate", "宫门", "scene"),
  ent("tower", "灯楼", "custom"),
  ent("nemo", "Nemo", "character"),
  ent("ghost", "幽灵", "character", { visible: false, announce: false }),
];

describe("codexMatcher（ADR-063）", () => {
  const match = codexMatcher(CODEX);
  const terms = (text: string) => match(text).map((m) => text.slice(m.start, m.end));

  it("名字与别称；最长匹配优先", () => {
    expect(terms("林大人和林照是一个人")).toEqual(["林大人", "林照"]);
    expect(match("林大人")[0]!.entity).toBe("lin");
  });

  it("少于 2 个字的名字不参与；不进图鉴的实体不匹配", () => {
    const m = codexMatcher([ent("x", "玉", "item"), ...CODEX]);
    expect(m("玉碎了，幽灵来了").map((x) => x.entity)).toEqual([]);
  });

  it("字母名字不在单词中间断开", () => {
    expect(terms("Nemo, Nemorous and aNemo")).toEqual(["Nemo"]);
  });

  it("没有图鉴段的旧包：什么都不匹配", () => {
    expect(codexMatcher([{ id: "a", name: "林照", type: "character" }])("林照")).toEqual([]);
  });
});

describe("playEntityPlayer（发布包图鉴段）", () => {
  const card = (id: string, player?: EntityCard["player"]) => EntityCard.parse({ id, type: "item", name: id, visual: { prompt: "", slots: [] }, ...(player ? { player } : {}) });

  it("没写过：进图鉴、开提示", () => {
    expect(playEntityPlayer(card("jade"), [card("jade")])).toEqual({ visible: true, announce: true });
  });

  it("相关条目只留进图鉴的其他实体；不进图鉴的只剩开关", () => {
    const cards = [card("jade", { title: " 信物 ", related: ["jade", "gate", "ghost"] }), card("gate"), card("ghost", { visible: false, bio: "秘密" })];
    expect(playEntityPlayer(cards[0]!, cards)).toEqual({ visible: true, announce: true, title: "信物", related: ["gate"] });
    expect(playEntityPlayer(cards[2]!, cards)).toEqual({ visible: false, announce: false });
  });
});

describe("codexState（由已看过的拍推出收录）", () => {
  it("在场、台词与旁白提到、@ 引用、选择卡提问都算收录；不进图鉴的不出现", () => {
    const s = codexState(bundle(CODEX), { seenBeats: ["s1#0", "s1#1", "s1#2"] });
    expect(s.enabled).toBe(true);
    expect([...s.collected].sort()).toEqual(["gate", "jade", "lin", "nemo", "su", "tower"]);
    expect(s.entries.map((e) => e.entity.id)).not.toContain("ghost");
  });

  it("只看过第一拍：在场的人物、场景与台词里提到的物品", () => {
    const s = codexState(bundle(CODEX), { seenBeats: ["s1#0"] });
    expect([...s.collected].sort()).toEqual(["gate", "jade", "lin", "su"]);
    expect(s.entries.find((e) => e.entity.id === "tower")!.collected).toBe(false);
  });

  it("有视频或有对白的拍，描述不算玩家看到的文字", () => {
    const b = bundle(CODEX);
    b.shots.s1!.beats[2] = { ...b.shots.s1!.beats[2]!, videoUrl: "/v.mp4" };
    expect(codexState(b, { seenBeats: ["s1#2"] }).collected.has("lin")).toBe(false);
  });

  it("分类按人物、物品、地点、词条排列，没有条目的分类不出现", () => {
    const s = codexState(bundle(CODEX.filter((e) => e.type !== "item")), { seenBeats: [] });
    expect(s.categories.map((c) => c.type)).toEqual(["character", "scene", "custom"]);
  });

  it("新内容：已收录、没点开看过的条目", () => {
    const s = codexState(bundle(CODEX), { seenBeats: ["s1#0"] });
    expect([...codexNewIds(s, {})].sort()).toEqual(["gate", "jade", "lin", "su"]);
    expect([...codexNewIds(s, { codexViewed: ["lin", "tower"] })].sort()).toEqual(["gate", "jade", "su"]);
  });

  it("旧包没有图鉴段：不启用、没有条目", () => {
    const old = bundle(CODEX.map(({ player: _p, ...e }) => e));
    expect(codexState(old, { seenBeats: ["s1#0"] })).toMatchObject({ enabled: false, entries: [], categories: [] });
  });
});

describe("beatAnnouncements（出场与收录提示）", () => {
  const kinds = (list: ReturnType<typeof beatAnnouncements>) => list.map((a) => `${a.kind}:${a.entity.id}`);

  it("人物在场亮出场卡；只在台词里提到的物品与人物静默；地点不提示", () => {
    // 第一拍：@宫门（地点）、@林照 在场，苏绾开口说话；台词提到玉佩
    expect(kinds(beatAnnouncements(bundle(CODEX), "s1", 0, new Set()))).toEqual(["intro:lin", "intro:su"]);
  });

  it("词条被提到就提示已收录；别称也算", () => {
    // 第三拍旁白提到「林大人」（别称）与「灯楼」（词条）
    expect(kinds(beatAnnouncements(bundle(CODEX), "s1", 2, new Set()))).toEqual(["collect:tower"]);
  });

  it("物品在场提示已出现", () => {
    const b = bundle(CODEX);
    b.shots.s1!.beats[1] = { ...b.shots.s1!.beats[1]!, description: "@玉佩 落在灯下" };
    expect(kinds(beatAnnouncements(b, "s1", 1, new Set()))).toEqual(["appear:jade", "collect:tower"]);
  });

  it("之前已收录的不再提示；announce: false 不提示；不进图鉴的不出现", () => {
    expect(kinds(beatAnnouncements(bundle(CODEX), "s1", 0, new Set(["lin"])))).toEqual(["intro:su"]);
    const quiet = CODEX.map((e) => (e.id === "su" ? { ...e, player: { visible: true, announce: false } } : e));
    expect(kinds(beatAnnouncements(bundle(quiet), "s1", 0, new Set()))).toEqual(["intro:lin"]);
    const hidden = CODEX.map((e) => (e.id === "lin" ? { ...e, player: { visible: false, announce: true } } : e));
    expect(kinds(beatAnnouncements(bundle(hidden), "s1", 0, new Set()))).toEqual(["intro:su"]);
  });

  it("旧包没有图鉴段：不提示", () => {
    expect(beatAnnouncements(bundle(CODEX.map(({ player: _p, ...e }) => e)), "s1", 0, new Set())).toEqual([]);
  });
});

describe("beatNameCard（人名题卡，ADR-063 C6）", () => {
  const withCard = (card: Beat["card"]) => {
    const b = bundle(CODEX.map((e) => (e.id === "lin" ? { ...e, player: { ...e.player!, title: "大理寺少卿" } } : e)));
    b.shots.s1!.beats[2] = { ...b.shots.s1!.beats[2]!, card };
    return b;
  };

  it("这一拍点名的人物:头衔缺省用图鉴头衔,写了就用这一刻的", () => {
    expect(beatNameCard(withCard({ entity: "lin" }), "s1", 2)).toMatchObject({ entity: { id: "lin" }, title: "大理寺少卿" });
    expect(beatNameCard(withCard({ entity: "lin", title: "新任大理寺卿" }), "s1", 2)?.title).toBe("新任大理寺卿");
  });

  it("不看图鉴开关与 announce:关了提示、不进图鉴的人物也亮;没头衔就不带", () => {
    const card = beatNameCard(withCard({ entity: "ghost" }), "s1", 2);
    expect(card?.entity.id).toBe("ghost");
    expect(card).not.toHaveProperty("title");
  });

  it("没有题卡、不是人物或实体已不在发布包里 → null", () => {
    expect(beatNameCard(withCard(undefined), "s1", 2)).toBeNull();
    expect(beatNameCard(withCard({ entity: "jade" }), "s1", 2)).toBeNull();
    expect(beatNameCard(withCard({ entity: "gone" }), "s1", 2)).toBeNull();
    expect(beatNameCard(withCard({ entity: "lin" }), "s1", 9)).toBeNull();
  });
});

describe("endingEchoes（回响，ADR-063 C7）", () => {
  it("按作者顺序给出名字、头像、台词与配音；说话人不在发布包里的跳过；没有回响为空", () => {
    const b = bundle([{ ...ent("lin", "林照", "character"), portraitUrl: "/p/lin.png" }, { ...ent("su", "苏绾", "character", undefined), fullFrontUrl: "/p/su.png" }]);
    expect(endingEchoes(b, "s1")).toEqual([]);
    b.shots.s1!.echoes = [
      { speaker: "su", text: "那封信是我写的。", voice: { url: "/v/su.mp3", ms: 2300 } },
      { speaker: "gone", text: "……" },
      { speaker: "lin", text: "我一直都知道。" },
    ];
    expect(endingEchoes(b, "s1")).toEqual([
      { speaker: "su", name: "苏绾", portraitUrl: "/p/su.png", text: "那封信是我写的。", voice: { url: "/v/su.mp3", ms: 2300 } },
      { speaker: "lin", name: "林照", portraitUrl: "/p/lin.png", text: "我一直都知道。" },
    ]);
    expect(endingEchoes(b, "missing")).toEqual([]);
  });
});

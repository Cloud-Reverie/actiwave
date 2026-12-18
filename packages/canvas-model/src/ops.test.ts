import { describe, expect, it } from "vitest";
import { Shot } from "@actiwave/dsl";
import { joinShotDoc, type ShotDoc } from "./doc";
import { applyOp, invertOp, keepMine, newAssetIds, opScope, replayOps, ShotOp, type OpOutcome } from "./ops";
import { jsonEqual } from "./json";

function shot(): ShotDoc {
  return joinShotDoc(Shot.parse({
    id: "s1",
    title: "雨夜",
    beats: [
      { id: "b1", description: "推门", dialogue: [{ id: "l1", speaker: "旁白", text: "夜深了" }, { id: "l2", speaker: "阿青", text: "有人吗" }] },
      { id: "b2", description: "灯亮" },
      { id: "b3", description: "回头" },
    ],
    choices: [{
      id: "c1", anchorBeat: "b3", narration: "怎么办",
      options: [{ id: "o1", label: "留下" }, { id: "o2", label: "离开", goto: "s2" }],
    }],
  }));
}

const beatIds = (s: Shot) => s.beats.map((b) => b.id);
const ok: OpOutcome = { status: "applied" };

describe("set", () => {
  it("旧值对得上才应用;已经是目标值算应用;别处改过同一个字段是冲突,带上现在的值", () => {
    const s = shot();
    const op: ShotOp = { op: "set", target: { kind: "beat", beat: "b2" }, field: "description", old: "灯亮", value: "灯灭" };
    const r = applyOp(s, op);
    expect(r.outcome).toEqual(ok);
    expect(r.shot.beats[1]!.description).toBe("灯灭");
    expect(s.beats[1]!.description).toBe("灯亮"); // 不改入参
    expect(applyOp(r.shot, op)).toEqual({ shot: r.shot, outcome: ok });
    const other = applyOp(s, { ...op, value: "灯闪" }).shot;
    expect(applyOp(other, op).outcome).toEqual({ status: "conflict", current: "灯闪" });
  });

  it("两边改不同的拍或不同的字段时自动合并", () => {
    const base = shot();
    const mine: ShotOp[] = [{ op: "set", target: { kind: "beat", beat: "b1" }, field: "description", old: "推门", value: "猛地推门" }];
    const theirs: ShotOp[] = [
      { op: "set", target: { kind: "beat", beat: "b2" }, field: "description", old: "灯亮", value: "灯灭" },
      { op: "set", target: { kind: "beat", beat: "b1" }, field: "shotSize", old: "中景", value: "特写" },
    ];
    const server = replayOps(base, theirs).shot;
    const r = replayOps(server, mine);
    expect(r.outcomes).toEqual([ok]);
    expect(r.shot.beats[0]).toMatchObject({ description: "猛地推门", shotSize: "特写" });
    expect(r.shot.beats[1]!.description).toBe("灯灭");
  });

  it("缺省 = 没有这个字段,和 null 不同;小对象的字段用点分,删光时整个对象去掉", () => {
    let s = shot();
    s = applyOp(s, { op: "set", target: { kind: "beat", beat: "b1" }, field: "video", value: null }).shot;
    expect(s.beats[0]!.video).toBeNull();
    expect(applyOp(s, { op: "set", target: { kind: "beat", beat: "b1" }, field: "video", value: { assetId: "a1" } }).outcome)
      .toEqual({ status: "conflict", current: null });
    s = applyOp(s, { op: "set", target: { kind: "shot" }, field: "ending.tone", value: "bad" }).shot;
    expect(s.ending).toEqual({ tone: "bad" });
    s = applyOp(s, { op: "set", target: { kind: "shot" }, field: "ending.tone", old: "bad" }).shot;
    expect("ending" in s).toBe(false);
  });

  it("台词按 id 找:别处在前面插了一句,改的还是原来那一句", () => {
    const s = applyOp(shot(), { op: "insert", list: { kind: "lines", beat: "b1" }, item: { id: "l0", speaker: "旁白", text: "雨很大" }, after: null }).shot;
    const r = applyOp(s, { op: "set", target: { kind: "line", beat: "b1", line: "l2" }, field: "text", old: "有人吗", value: "有人在吗" });
    expect(r.shot.beats[0]!.dialogue.map((l) => [l.id, l.text])).toEqual([["l0", "雨很大"], ["l1", "夜深了"], ["l2", "有人在吗"]]);
  });

  it("当场拒绝:没登记的字段、目标不在了、形状不对、章节不存在、一拍接两个交互", () => {
    const s = shot();
    expect(applyOp(s, { op: "set", target: { kind: "beat", beat: "b1" }, field: "id", old: "b1", value: "bx" }).outcome).toMatchObject({ status: "rejected", rule: "field" });
    expect(applyOp(s, { op: "set", target: { kind: "beat", beat: "nope" }, field: "description", value: "x" }).outcome).toMatchObject({ status: "rejected", rule: "target-missing" });
    expect(applyOp(s, { op: "set", target: { kind: "beat", beat: "b1" }, field: "shotSize", old: "中景", value: "超远" }).outcome).toMatchObject({ status: "rejected", rule: "shape" });
    expect(applyOp(s, { op: "set", target: { kind: "shot" }, field: "chapter", value: "ch9" }, { chapterIds: new Set(["ch1"]) }).outcome).toMatchObject({ status: "rejected", rule: "chapter-missing" });
    expect(applyOp(s, { op: "set", target: { kind: "shot" }, field: "chapter", value: "ch1" }, { chapterIds: new Set(["ch1"]) }).outcome).toEqual(ok);
    const second = { id: "c2", anchorBeat: "b3", narration: "", options: [{ id: "o3", label: "甲" }, { id: "o4", label: "乙" }] };
    expect(applyOp(s, { op: "insert", list: { kind: "choices" }, item: second, after: "c1" }).outcome).toMatchObject({ status: "rejected", rule: "port-capacity" });
    expect(applyOp(s, { op: "insert", list: { kind: "choices" }, item: { ...second, anchorBeat: "b2" }, after: "c1" }).outcome).toEqual(ok);
  });
});

describe("列表:加、删、调顺序", () => {
  it("加一拍:排在谁后面;null 排第一;那一项已经不在了就排到最后;重发同一项算应用,id 撞上别的内容就拒绝", () => {
    const s = shot();
    const item = { id: "b9", description: "新的一拍" };
    expect(beatIds(applyOp(s, { op: "insert", list: { kind: "beats" }, item, after: "b1" }).shot)).toEqual(["b1", "b9", "b2", "b3"]);
    expect(beatIds(applyOp(s, { op: "insert", list: { kind: "beats" }, item, after: null }).shot)).toEqual(["b9", "b1", "b2", "b3"]);
    const r = applyOp(s, { op: "insert", list: { kind: "beats" }, item, after: "gone" });
    expect(beatIds(r.shot)).toEqual(["b1", "b2", "b3", "b9"]);
    expect(r.shot.beats[3]).toMatchObject({ durationMs: 2000, shotSize: "中景", dialogue: [] }); // 存的是补齐缺省值后的样子
    expect(applyOp(r.shot, { op: "insert", list: { kind: "beats" }, item, after: "gone" }).outcome).toEqual(ok);
    expect(applyOp(r.shot, { op: "insert", list: { kind: "beats" }, item: { id: "b9", description: "别的" }, after: null }).outcome).toMatchObject({ rule: "duplicate-id" });
  });

  it("删一拍:旧值对得上才删;别处已经删了算应用;别处改过就冲突;最后一拍不能删", () => {
    const s = shot();
    const old = s.beats[1]!;
    const del: ShotOp = { op: "delete", list: { kind: "beats" }, id: "b2", old, after: "b1" };
    const r = applyOp(s, del);
    expect(beatIds(r.shot)).toEqual(["b1", "b3"]);
    expect(applyOp(r.shot, del).outcome).toEqual(ok);
    const edited = applyOp(s, { op: "set", target: { kind: "beat", beat: "b2" }, field: "description", old: "灯亮", value: "灯灭" }).shot;
    expect(applyOp(edited, del).outcome).toMatchObject({ status: "conflict", current: { id: "b2", description: "灯灭" } });
    const one = Shot.parse({ id: "s9", beats: [{ id: "x1" }] });
    expect(applyOp(one, { op: "delete", list: { kind: "beats" }, id: "x1", old: one.beats[0]!, after: null }).outcome).toMatchObject({ status: "rejected", rule: "shape" });
  });

  it("调顺序:原来排在谁后面对得上才动;已经在目标位置算应用;别处调过就冲突", () => {
    const s = shot();
    const mv: ShotOp = { op: "move", list: { kind: "beats" }, id: "b3", after: null, oldAfter: "b2" };
    const r = applyOp(s, mv);
    expect(beatIds(r.shot)).toEqual(["b3", "b1", "b2"]);
    expect(applyOp(r.shot, mv).outcome).toEqual(ok);
    const moved = applyOp(s, { op: "move", list: { kind: "beats" }, id: "b3", after: "b1", oldAfter: "b2" }).shot;
    expect(applyOp(moved, mv).outcome).toEqual({ status: "conflict", current: "b1" });
  });

  it("选项和台词各在自己的卡、自己的拍里;选项至少两个", () => {
    const s = shot();
    const opts = applyOp(s, { op: "insert", list: { kind: "options", choice: "c1" }, item: { id: "o3", label: "躲起来" }, after: "o1" }).shot;
    expect(opts.choices[0]!.options.map((o) => o.id)).toEqual(["o1", "o3", "o2"]);
    const o2 = s.choices[0]!.options[1]!;
    expect(applyOp(s, { op: "delete", list: { kind: "options", choice: "c1" }, id: "o2", old: o2, after: "o1" }).outcome).toMatchObject({ rule: "shape" });
    expect(applyOp(s, { op: "insert", list: { kind: "lines", beat: "nope" }, item: { id: "l9", speaker: "旁白", text: "x" }, after: null }).outcome).toMatchObject({ rule: "target-missing" });
  });
});

describe("逆操作、保留我的、操作范围、新接上的素材", () => {
  const cases: ShotOp[] = [
    { op: "set", target: { kind: "beat", beat: "b1" }, field: "description", old: "推门", value: "猛地推门" },
    { op: "set", target: { kind: "beat", beat: "b1" }, field: "cameraMoveNote", value: "缓慢" },
    { op: "set", target: { kind: "option", choice: "c1", option: "o2" }, field: "goto", old: "s2" },
    { op: "insert", list: { kind: "beats" }, item: { id: "b9", description: "新" }, after: "b2" },
    { op: "move", list: { kind: "lines", beat: "b1" }, id: "l2", after: null, oldAfter: "l1" },
  ];
  it.each(cases)("应用后再应用逆操作回到原样:$op", (op) => {
    const s = shot();
    const r = applyOp(s, op);
    expect(r.outcome).toEqual(ok);
    const back = applyOp(r.shot, invertOp(op)); // 加一拍时没写的缺省字段,删除时按补齐后的样子比对
    expect(back.outcome).toEqual(ok);
    expect(jsonEqual(back.shot, s)).toBe(true);
  });

  it("删除的逆操作把整项加回原处", () => {
    const s = shot();
    const del: ShotOp = { op: "delete", list: { kind: "beats" }, id: "b2", old: s.beats[1]!, after: "b1" };
    const back = applyOp(applyOp(s, del).shot, invertOp(del)).shot;
    expect(jsonEqual(back, s)).toBe(true);
  });

  it("冲突时保留我的:旧值换成现在的值再发一次就能应用", () => {
    const s = applyOp(shot(), { op: "set", target: { kind: "beat", beat: "b2" }, field: "description", old: "灯亮", value: "灯闪" }).shot;
    const op: ShotOp = { op: "set", target: { kind: "beat", beat: "b2" }, field: "description", old: "灯亮", value: "灯灭" };
    const r = applyOp(s, op);
    expect(r.outcome.status).toBe("conflict");
    const again = applyOp(s, keepMine(op, r.outcome as Extract<OpOutcome, { status: "conflict" }>));
    expect(again.outcome).toEqual(ok);
    expect(again.shot.beats[1]!.description).toBe("灯灭");
  });

  it("操作范围:字段或列表", () => {
    expect(opScope(cases[0]!)).toEqual({ target: { kind: "beat", beat: "b1" }, field: "description" });
    expect(opScope(cases[4]!)).toEqual({ target: { kind: "beat", beat: "b1" }, field: "@order:lines" });
    expect(opScope(cases[3]!)).toEqual({ target: { kind: "shot" }, field: "@items:beats" });
  });

  it("新接上的素材只算新值里有、旧值里没有的", () => {
    expect(newAssetIds({ op: "set", target: { kind: "beat", beat: "b1" }, field: "video", old: { assetId: "a1" }, value: { assetId: "a2" } })).toEqual(["a2"]);
    expect(newAssetIds({ op: "set", target: { kind: "line", beat: "b1", line: "l1" }, field: "voice", old: { asset: { assetId: "v1" }, text: "x" }, value: { asset: { assetId: "v1" }, text: "y" } })).toEqual([]);
    expect(newAssetIds({ op: "insert", list: { kind: "choices" }, after: null, item: { id: "c2", anchorBeat: "b2", options: [], idle: { clips: [{ src: { asset: { assetId: "v9" } } }] } } })).toEqual(["v9"]);
  });
});

describe("操作的形状", () => {
  it("收到的操作先按 schema 解析:不认识的种类和多余的键都拒绝", () => {
    expect(ShotOp.safeParse({ op: "set", target: { kind: "beat", beat: "b1" }, field: "description", value: "x" }).success).toBe(true);
    expect(ShotOp.safeParse({ op: "set", target: { kind: "beat", beat: "b1", extra: 1 }, field: "description" }).success).toBe(false);
    expect(ShotOp.safeParse({ op: "drop", list: { kind: "beats" } }).success).toBe(false);
    expect(ShotOp.safeParse({ op: "insert", list: { kind: "beats" }, item: { id: "b9" } }).success).toBe(false); // after 必填
  });
});

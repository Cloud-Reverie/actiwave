import { describe, expect, it } from "vitest";
import { beatKey, chooseFrame, latestByBeat, latestRoundByNode, type BeatAssetRow } from "./frame-wall";

/** 当前首帧规则(整改计划 3.3) */
let seq = 0;
const at = (min: number) => new Date(Date.UTC(2026, 10, 25, 10, min));
const frame = (min: number, extra: Partial<BeatAssetRow> & { batchKey?: string; candidates?: number } = {}): BeatAssetRow => {
  const { batchKey, candidates, ...rest } = extra;
  return {
    id: `f${++seq}`,
    kind: "image",
    status: "ready",
    createdAt: at(min),
    adopted: false,
    meta: null,
    provenance: { shotId: "s1", beatId: "b1", ...(batchKey ? { batchKey } : {}), ...(candidates ? { candidates } : {}) },
    ...rest,
  };
};
const newestFirst = (rows: BeatAssetRow[]) => [...rows].sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());

describe("chooseFrame", () => {
  it("旧数据(都是单张):取最新一张", () => {
    const old = frame(1);
    const latest = frame(2);
    expect(chooseFrame(newestFirst([old, latest]))).toBe(latest);
  });

  it("一轮多张还没挑:不自动顶替之前的单张", () => {
    const single = frame(1);
    const a = frame(5, { batchKey: "k", candidates: 2 });
    const b = frame(5, { batchKey: "k", candidates: 2 });
    expect(chooseFrame(newestFirst([single, a, b]))).toBe(single);
  });

  it("一轮多张、之前什么都没有:退回最新一张,视频仍能放行", () => {
    const a = frame(5, { batchKey: "k", candidates: 2 });
    const b = frame(6, { batchKey: "k", candidates: 2 });
    expect(chooseFrame(newestFirst([a, b]))).toBe(b);
  });

  it("挑中的优先;多次挑选以最后一次为准", () => {
    const a = frame(5, { batchKey: "k", candidates: 2, adopted: true, meta: { pickedAt: at(30).toISOString() } });
    const b = frame(5, { batchKey: "k", candidates: 2, adopted: true, meta: { pickedAt: at(20).toISOString() } });
    expect(chooseFrame(newestFirst([a, b]))).toBe(a);
  });

  it("挑选之后又单拍生成了一张:新的单张为准", () => {
    const a = frame(5, { batchKey: "k", candidates: 2, adopted: true, meta: { pickedAt: at(6).toISOString() } });
    const later = frame(40);
    expect(chooseFrame(newestFirst([a, later]))).toBe(later);
  });

  it("没有就绪的:undefined", () => {
    expect(chooseFrame([frame(1, { status: "pending" })])).toBeUndefined();
  });
});

describe("latestByBeat", () => {
  it("同一轮候选按编号排,与查询返回顺序无关", () => {
    const one = frame(5, { batchKey: "k", candidates: 2 });
    const two = frame(5, { batchKey: "k", candidates: 2 });
    (one.provenance as Record<string, unknown>).candidate = 1;
    (two.provenance as Record<string, unknown>).candidate = 2;
    expect(latestByBeat([two, one]).get(beatKey("s1", "b1"))!.round).toEqual([one, two]);
    expect(latestByBeat([one, two]).get(beatKey("s1", "b1"))!.round).toEqual([one, two]);
  });

  it("最新一轮的候选归在一起,视频单独取最新", () => {
    const old = frame(1, { batchKey: "old" });
    const a = frame(5, { batchKey: "k", candidates: 2, status: "pending" });
    const b = frame(5, { batchKey: "k", candidates: 2 });
    const video: BeatAssetRow = { id: "v1", kind: "video", status: "ready", createdAt: at(3), provenance: { shotId: "s1", beatId: "b1" } };
    const hit = latestByBeat(newestFirst([old, a, b, video])).get(beatKey("s1", "b1"))!;
    expect(hit.round.map((r) => r.id).sort()).toEqual([a.id, b.id].sort());
    expect(hit.chosenFrame).toBe(old);
    expect(hit.video).toBe(video);
  });
});

describe("latestRoundByNode", () => {
  const img = (min: number, nodeId: string, round: string, candidate?: number, shotId = "s1"): BeatAssetRow => ({
    id: `n${++seq}`, kind: "image", status: "ready", createdAt: at(min), adopted: false, meta: null,
    provenance: { shotId, nodeId, batchKey: round, ...(candidate ? { candidate, candidates: 2 } : {}) },
  });

  it("每个节点只取最新一轮,按候选编号排;分镜不同的同名节点分开", () => {
    const old = img(1, "n1", "r1");
    const b2 = img(3, "n1", "r2", 2);
    const b1 = img(3, "n1", "r2", 1);
    const other = img(2, "n1", "r9", undefined, "s2");
    const video: BeatAssetRow = { id: "v", kind: "video", status: "ready", createdAt: at(4), provenance: { shotId: "s1", nodeId: "n1" } };
    const out = latestRoundByNode(newestFirst([old, b2, b1, other, video]));
    expect(out.get(beatKey("s1", "n1"))).toEqual([b1, b2]);
    expect(out.get(beatKey("s2", "n1"))).toEqual([other]);
    expect(out.size).toBe(2);
  });
});

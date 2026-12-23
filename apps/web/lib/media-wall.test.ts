import { describe, expect, it } from "vitest";
import type { BoardBatchSummaryItem, FrameWallItem, FrameWallShot } from "@actiwave/api";
import { affordableLead, canFrame, canVideo, hasNewRound, mediaChip, mediaError, mediaStage, readableText, resetDay, shotLeadText } from "./media-wall";

const asset = (id: string, status: "ready" | "pending" | "failed", error: string | null = null) => ({ id, status, url: status === "ready" ? `/f/${id}` : null, error, createdAt: "2026-12-23T00:00:00Z" });
const beat = (over: Partial<FrameWallItem> = {}): FrameWallItem => ({
  shotId: "s1", shotTitle: "开场", beatId: "b1", beatIndex: 0, durationMs: 4000, description: "", characters: [],
  first: { kind: "none" }, frameUrl: null, candidates: [], video: null, playing: null, ...over,
});

describe("一拍做到哪儿", () => {
  it("缺首帧、首帧好了、视频好了", () => {
    expect(mediaStage(beat())).toBe("missing");
    const framed = beat({ first: { kind: "ai", nodeId: "n", picked: { assetId: "a" } }, frameUrl: "/f/a", candidates: [asset("a", "ready"), asset("b", "ready")] });
    expect([mediaStage(framed), mediaChip(framed).label, canFrame(framed), canVideo(framed), hasNewRound(framed)]).toEqual(["framed", "首帧好了", true, true, false]);
    expect(mediaStage({ ...framed, playing: { assetId: "v", url: "/f/v" } })).toBe("filmed");
  });

  it("正在做、没做成、又出了一轮", () => {
    const busy = beat({ first: { kind: "ai", nodeId: "n" }, candidates: [asset("a", "pending")] });
    expect([mediaChip(busy).label, canFrame(busy), canVideo(busy)]).toEqual(["正在出图", false, false]);
    const failed = beat({ first: { kind: "ai", nodeId: "n" }, candidates: [asset("a", "failed", "图片没通过审核")] });
    expect([mediaChip(failed).label, mediaError(failed)]).toEqual(["没出成", "首帧没出成：图片没通过审核"]);
    // 视频重做失败,原来那段还在播:状态不变,只写一行原因
    const redo = beat({ frameUrl: "/f/a", playing: { assetId: "v", url: "/f/v" }, video: asset("w", "failed", "超时") });
    expect([mediaChip(redo).label, mediaError(redo)]).toEqual(["视频好了", "视频没做成：超时"]);
    expect(hasNewRound(beat({ first: { kind: "ai", nodeId: "n", picked: { assetId: "old" } }, frameUrl: "/f/old", candidates: [asset("a", "ready")] }))).toBe(true);
  });
});

it("内容里的 @ 引用读成普通的字", () => {
  expect(readableText("雨点砸在@零点分拣站 的铁皮顶棚上，@陈默  抬头 @旧包裹 。@Lin walks in")).toBe("雨点砸在零点分拣站的铁皮顶棚上，陈默抬头 旧包裹。Lin walks in");
});

it("镜头标题后面写清楚从哪儿走到这里", () => {
  const order = new Map([["s1", 1], ["s2", 2], ["s3", 3], ["s4", 4], ["s5", 5]]);
  const lead = (shotId: string, over: Partial<NonNullable<FrameWallShot["lead"]>> | null) =>
    shotLeadText({ shotId, title: null, lead: over && { start: false, ending: false, after: [], choices: [], ...over } }, order);
  expect(lead("s1", { start: true })).toBe("故事开头");
  expect(lead("s2", { after: ["s1"] })).toBe("接着上一镜");
  expect(lead("s5", { after: ["s4", "s3"] })).toBe("接着第 3、4 镜");
  expect(lead("s3", { choices: [{ from: "s2", label: "撕开封口" }] })).toBe("选「撕开封口」到这里");
  expect(lead("s4", { ending: true, after: ["s3"] })).toBe("结局");
  expect(lead("s4", null)).toBe("还没接进故事");
});

it("点数不够时按剧情顺序从头做", () => {
  const item = (beatId: string, pool: boolean, estimateMpt: number | null = 100): BoardBatchSummaryItem => ({
    shotId: "s1", beatId, label: beatId, category: "go", amount: 4, estimateListMpt: estimateMpt, estimateMpt, pool: pool ? { id: "p", name: "每日" } : null,
  });
  // 中间一拍不够、后面便宜的一拍够:也只做到前面,剧情不会跳着动
  expect(affordableLead([item("a", true), item("b", true), item("c", false), item("d", true)]).map((x) => x.beatId)).toEqual(["a", "b"]);
  expect(affordableLead([item("a", true), item("b", true)])).toHaveLength(2);
});

it("下次发点数的日子", () => {
  const now = new Date(2026, 11, 23, 12, 0);
  expect(resetDay(new Date(2026, 11, 24, 0, 0).toISOString(), now)).toBe("明天");
  expect(resetDay(new Date(2026, 11, 23, 20, 5).toISOString(), now)).toBe("今天 20:05");
  expect(resetDay(new Date(2026, 11, 30, 0, 0).toISOString(), now)).toBe("12 月 30 日");
  expect(resetDay(null, now)).toBeNull();
});

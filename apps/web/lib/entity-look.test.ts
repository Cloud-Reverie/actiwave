import { describe, expect, it } from "vitest";
import { faceOf, fillAnglesLabel, imageAt, lookStatus, missingAngles, roundFailure } from "./entity-look";

const slot = (name: string, url: string | null = `/${name}.png`) => ({ slot: name, url, assetId: `a_${name}`, variant: name });
const person = (slots: ReturnType<typeof slot>[], anchor: string | null = null, drawing: string[] = []) => ({
  type: "character" as const, drawing,
  media: { images: slots.length, audio: false, slots, anchor: anchor ? { assetId: "a", variant: null, url: anchor } : null },
});
const scene = (slots: ReturnType<typeof slot>[], drawing: string[] = []) => ({ type: "scene" as const, drawing, media: { images: 0, audio: false, slots, anchor: null } });

describe("设定图的显示", () => {
  it("列表里先显示定妆照,没有时用头像、其他角度;读不到的图不算", () => {
    expect(faceOf(person([slot("portrait")], "/anchor.png"))).toBe("/anchor.png");
    expect(faceOf(person([slot("full_front"), slot("portrait")]))).toBe("/portrait.png");
    expect(faceOf(person([slot("portrait", null)]))).toBeNull();
    expect(imageAt(person([slot("portrait")]), "portrait")).toEqual({ assetId: "a_portrait", variant: "portrait", url: "/portrait.png" });
  });
  it("状态按主图说:定好了、正在出、还没有", () => {
    expect(lookStatus(person([], "/a.png"))).toEqual({ text: "定妆照好了", tone: "ok" });
    expect(lookStatus(person([slot("portrait")])).text).toBe("还没定长相");
    expect(lookStatus(person([], null, ["anchor"]))).toEqual({ text: "正在定长相…", tone: "busy" });
    // 已经有图、又在出新的一轮:还是「好了」
    expect(lookStatus(person([], "/a.png", ["anchor"])).tone).toBe("ok");
    expect(lookStatus(scene([slot("establishing")])).text).toBe("定场图好了");
    expect(lookStatus(scene([])).text).toBe("还没有定场图");
  });
  it("补角度的按钮:正在出的不算缺", () => {
    expect(fillAnglesLabel(person([], "/a.png"))).toBe("出其他 5 个角度");
    const four = ["portrait", "full_front", "full_back", "full_left"].map((s) => slot(s));
    expect(fillAnglesLabel(person(four, "/a.png"))).toBe("补上右侧");
    expect(fillAnglesLabel(person(four.slice(2), "/a.png"))).toBe("补上 3 个角度");
    expect(fillAnglesLabel(person(four, "/a.png", ["full_right"]))).toBeNull();
    expect(missingAngles(scene([]))).toEqual([]);
  });
  it("最近一轮全没出来才报原因", () => {
    const c = (status: "ready" | "failed" | "pending", error: string | null = null) => ({ assetId: "a", variant: null, status, url: null, error });
    const round = (...candidates: ReturnType<typeof c>[]) => ({ rounds: [{ round: "r", createdAt: "", candidates }] });
    expect(roundFailure(round(c("failed"), c("failed", "内容没通过审核")))).toBe("内容没通过审核");
    expect(roundFailure(round(c("failed"), c("ready")))).toBeNull();
    expect(roundFailure(round(c("failed"), c("pending")))).toBeNull();
    expect(roundFailure(undefined)).toBeNull();
  });
});

/**
 * 技能的模型顺序(ADR-083):调用顺序、受理时挑第一个能用的、渠道明确没收下请求的判断、创作者点名的模型能不能用。
 */
import { describe, expect, it } from "vitest";
import type { CAiChannelRow, CAiModelRow } from "@actiwave/db";
import { callOrder, firstUsable, isNotAccepted, namedModelProblem, type SkillModel, type SkillPlan } from "@actiwave/db/ai";
import { SKILL_CATALOG, skillOf } from "@actiwave/db/skills";

const channel = (over: Partial<CAiChannelRow> = {}) => ({ id: "ch", enabled: true, cooldownUntil: null, ...over }) as CAiChannelRow;
const model = (key: string, over: Partial<CAiModelRow> = {}) => ({ key, name: key, scope: "creator", modality: "chat", ...over }) as CAiModelRow;
const sm = (key: string, m: Partial<CAiModelRow> = {}, c: Partial<CAiChannelRow> = {}): SkillModel => ({ model: model(key, m), channel: channel(c) });
const plan = (skill: string, order: SkillModel[], settings: { defaultModel?: string | null; creatorChoice?: boolean } = {}): SkillPlan => ({
  skill,
  settings: { skill, defaultModel: settings.defaultModel ?? order[0]?.model.key ?? null, creatorChoice: settings.creatorChoice ?? true } as SkillPlan["settings"],
  order,
});

describe("调用顺序与受理", () => {
  it("默认模型排第一,其余保持列表顺序(「设为默认」不改列表顺序)", () => {
    const list = [sm("a"), sm("b"), sm("c")];
    expect(callOrder("b", list).map((m) => m.model.key)).toEqual(["b", "a", "c"]);
    expect(callOrder(null, list).map((m) => m.model.key)).toEqual(["a", "b", "c"]);
    expect(callOrder("x", list).map((m) => m.model.key)).toEqual(["a", "b", "c"]);
  });

  it("挑第一个能用的:跳过下线、渠道停用、渠道冷却、不支持这次参数的、这次试过的", () => {
    const now = new Date("2026-12-18T12:00:00Z");
    const order = [
      sm("offline", { scope: "offline" }),
      sm("disabled", {}, { enabled: false }),
      sm("cooling", {}, { cooldownUntil: new Date("2026-12-18T12:05:00Z") }),
      sm("no-audio"),
      sm("tried"),
      sm("ok"),
    ];
    const pick = firstUsable(order, { now, supports: (m) => m.model.key !== "no-audio", skip: new Set(["tried"]) });
    expect(pick?.model.key).toBe("ok");
    // 冷却过了就又能用
    expect(firstUsable([sm("cooled", {}, { cooldownUntil: new Date("2026-12-18T11:00:00Z") })], { now })?.model.key).toBe("cooled");
    expect(firstUsable([sm("offline", { scope: "offline" })])).toBeNull();
  });
});

describe("渠道明确没收下请求才换模型", () => {
  it("429、5xx、连不上算;4xx、超时、连接中途断开不算(可能已经收下)", () => {
    expect(isNotAccepted({ status: 429 })).toBe(true);
    expect(isNotAccepted({ status: 503 })).toBe(true);
    expect(isNotAccepted({ httpStatus: 500 })).toBe(true);
    expect(isNotAccepted({ code: "ECONNREFUSED" })).toBe(true);
    expect(isNotAccepted(Object.assign(new Error("fetch failed"), { cause: { code: "ENOTFOUND" } }))).toBe(true);
    expect(isNotAccepted({ status: 400 })).toBe(false);
    expect(isNotAccepted({ status: 401 })).toBe(false);
    expect(isNotAccepted({ code: "ECONNRESET" })).toBe(false);
    expect(isNotAccepted(new Error("请求超时"))).toBe(false);
    expect(isNotAccepted(null)).toBe(false);
  });
});

describe("创作者点名的模型", () => {
  it("要在技能的模型顺序里,并且是默认模型,或者开放给创作者且技能允许自选", () => {
    const own = plan("video.beat", [sm("seedance"), sm("h3"), sm("inner", { scope: "internal" })]);
    expect(namedModelProblem(model("seedance"), [own])).toBeNull();
    expect(namedModelProblem(model("h3"), [own])).toBeNull();
    expect(namedModelProblem(model("inner", { scope: "internal" }), [own])).toContain("不能用于「生成视频」");
    expect(namedModelProblem(model("elsewhere"), [own])).toContain("不能用于");
    // 不允许创作者选择:只剩默认模型能点名
    const locked = plan("video.beat", own.order, { defaultModel: "seedance", creatorChoice: false });
    expect(namedModelProblem(model("seedance"), [locked])).toBeNull();
    expect(namedModelProblem(model("h3"), [locked])).toContain("不能用于");
    // 内部模型做了默认也能点名(作品里存的是默认模型)
    expect(namedModelProblem(model("inner", { scope: "internal" }), [plan("video.beat", own.order, { defaultModel: "inner" })])).toBeNull();
  });

  it("写画面提示词和写视频提示词共用选择器:任一个的顺序里有就行,自选开关看写视频提示词", () => {
    const video = plan("shot.beat.videoprompt", [sm("deepseek"), sm("m3")]);
    const image = plan("shot.beat.imageprompt", [sm("deepseek")]);
    expect(namedModelProblem(model("m3"), [image, video])).toBeNull();
    const videoLocked = plan("shot.beat.videoprompt", video.order, { creatorChoice: false });
    const imageOpen = plan("shot.beat.imageprompt", [sm("deepseek"), sm("m3")], { creatorChoice: true });
    expect(namedModelProblem(model("m3"), [imageOpen, videoLocked])).toContain("不能用于「写画面提示词」");
  });
});

describe("技能清单", () => {
  it("技能键不重复;共用选择器的技能指向有选择器的技能;小秘书对话已有调用入口,标题与摘要还没有", () => {
    const keys = SKILL_CATALOG.map((s) => s.key);
    expect(new Set(keys).size).toBe(keys.length);
    for (const s of SKILL_CATALOG.filter((x) => x.pickWith)) expect(skillOf(s.pickWith!)?.creatorPick).toBe(true);
    expect(skillOf("assistant.chat")?.pending).toBeUndefined();
    expect(skillOf("assistant.util")?.pending).toBeTruthy();
  });
});

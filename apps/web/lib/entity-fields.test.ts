import { describe, expect, it } from "vitest";
import type { CodexEntityInfo, CodexImages } from "@actiwave/api";
import { fieldProblem, patchOf, sameField, serverOfEntity, serverOfImages, shownField } from "./entity-fields";
import { playerDraftOf, playerSummary } from "./entity-player";

const chen = {
  revision: 3, slug: "chen", type: "character", name: "陈默", profile: "简介", visualPrompt: "", voice: null, player: { title: "快递员" },
  text: { identity: "夜间快递员", other: "别的键" }, media: { images: 0, audio: false, slots: [] },
} as unknown as CodexEntityInfo;
const images = {
  revision: 3, uses: [],
  slots: [
    { slot: "anchor", followText: "f", basis: "b", prompt: { src: "mine", text: "我写的", writtenAt: "2026-12-25T00:00:00Z" }, modelKey: "m", count: 2, width: 1024, height: 1280, promptMax: 1500, rounds: [] },
    { slot: "portrait", followText: "f", basis: "b", prompt: null, modelKey: null, count: 3, width: 1024, height: 1024, promptMax: 1500, rounds: [] },
  ],
} as unknown as CodexImages;

describe("条目拍平成字段", () => {
  it("只提交改过的;身份年龄这一组、一格出图设置要整组带上", () => {
    const fields: Record<string, unknown> = { ...serverOfEntity(chen).fields, ...serverOfImages("character", images).fields, "text/age": " 二十五岁 ", "gen/anchor/count": 4 };
    const value = (f: string) => fields[f];
    expect(patchOf("character", ["text/age"], value)).toEqual({ text: { identity: "夜间快递员", age: "二十五岁", personality: "", quote: "" } });
    expect(patchOf("character", ["gen/anchor/count"], value)).toEqual({ gen: { anchor: { prompt: images.slots[0]!.prompt, modelKey: "m", count: 4 } } });
    expect(patchOf("character", ["name", "voice"], value)).toEqual({ name: "陈默", voice: null });
  });

  it("张数和默认一样时不记;一格都没改过就是 null(都用默认)", () => {
    const fields = serverOfImages("character", images).fields;
    expect(fields["gen/anchor/count"]).toBeNull();
    expect(fields["gen/portrait/count"]).toBe(3);
    expect(patchOf("character", ["gen/portrait/count"], () => null)).toEqual({ gen: { portrait: null } });
  });

  it("首尾空格、只有写的时间不同,都算没改", () => {
    expect(sameField("profile", "简介 ", "简介")).toBe(true);
    const p = images.slots[0]!.prompt!;
    expect(sameField("gen/anchor/prompt", p, { ...p, writtenAt: "2026-12-26T00:00:00Z" })).toBe(true);
    expect(sameField("gen/anchor/prompt", p, { ...p, src: "ai" })).toBe(false);
    expect(sameField("player", playerDraftOf({ title: "快递员" }), playerDraftOf({ title: "快递员 " }))).toBe(true);
  });

  it("名字清空、别称太长不能存;冲突框里空的写「（空）」", () => {
    expect(fieldProblem("name", " ")).toBe("名字不能空着");
    expect(fieldProblem("player", { ...playerDraftOf(null), aliases: "这个别称实在是太长了长到超过二十个字的限制了吧" })).toContain("超过 20 个字");
    expect(shownField("profile", "")).toBe("（空）");
    expect(shownField("gen/anchor/prompt", null)).toBe("（跟随档案）");
  });

  it("图鉴资料收起时写填了哪几项", () => {
    expect(playerSummary("character", playerDraftOf({ title: "快递员", intro: "送零点的包裹", aliases: ["小陈"] }))).toBe("头衔、一句介绍、别称 · 已填 3 项");
    expect(playerSummary("scene", playerDraftOf(null))).toBe("类别、一句介绍、别称 · 还没填");
    expect(playerSummary("item", playerDraftOf({ visible: false }))).toBe("不放进图鉴，玩家看不到它");
  });
});

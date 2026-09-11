import { describe, expect, it } from "vitest";
import { extractMentions } from "./types";

describe("extractMentions 全角标点截断(AI 中文正文)", () => {
  it("全角逗号/分号/问叹/括号都截断引用 token", () => {
    expect(extractMentions("@航海日志，指腹轻抚封面")).toEqual(["航海日志"]);
    expect(extractMentions("@周；他抬头")).toEqual(["周"]);
    expect(extractMentions("@灯塔？谁在那里")).toEqual(["灯塔"]);
    expect(extractMentions("（@林恪）站在窗前")).toEqual(["林恪"]);
  });
  it("半角标点与空白截断行为不变", () => {
    expect(extractMentions("@沈雾 站在 @灯塔值班室 里")).toEqual(["沈雾", "灯塔值班室"]);
    expect(extractMentions("@林恪,转身")).toEqual(["林恪"]);
  });
});

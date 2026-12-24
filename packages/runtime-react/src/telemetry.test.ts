import { describe, expect, it } from "vitest";
import type { EngineCommand } from "@actiwave/runtime-core";
import { telemetryOfStep, withContentLang } from "./telemetry";

const beat = (shot: string, beatIndex: number) => ({ type: "RENDER_BEAT", shot, beatIndex, sprites: [], narration: "", dialogue: [] }) as unknown as EngineCommand;

describe("telemetryOfStep", () => {
  it("只在一幕的第一拍记进入分镜;同幕推进不记", () => {
    expect(telemetryOfStep({ type: "ADVANCE" }, [beat("s1", 0)])).toEqual([{ type: "shot", key: "s1" }]);
    expect(telemetryOfStep({ type: "ADVANCE" }, [beat("s1", 2)])).toEqual([]);
  });

  it("做出选择带停留时长,随后进入的分镜与到达的结局一并记", () => {
    expect(telemetryOfStep({ type: "SELECT_OPTION", optionId: "o2" }, [beat("s3", 0)], 4231.6)).toEqual([
      { type: "choice", key: "o2", ms: 4232 },
      { type: "shot", key: "s3" },
    ]);
    expect(telemetryOfStep({ type: "ADVANCE" }, [{ type: "END", endingShot: "e1" }])).toEqual([{ type: "ending", key: "e1" }]);
  });

  it("在选路页挑了一章:记章节与停留时长,随后进入的分镜照记;去不了的不记", () => {
    expect(telemetryOfStep({ type: "SELECT_CHAPTER", chapter: "ch-d" }, [beat("d1", 0)], 900)).toEqual([
      { type: "chapter", key: "ch-d", ms: 900 },
      { type: "shot", key: "d1" },
    ]);
    expect(telemetryOfStep({ type: "SELECT_CHAPTER", chapter: "ch-x" }, [])).toEqual([]);
  });

  it("没有停留时长时不带 ms", () => {
    expect(telemetryOfStep({ type: "SELECT_OPTION", optionId: "o1" }, [])).toEqual([{ type: "choice", key: "o1" }]);
  });
});

describe("埋点记语言(ADR-074 第 5 期)", () => {
  it("有内容语言时每条事件带上", () => {
    expect(withContentLang([{ type: "start", key: "new" }, { type: "shot", key: "s1" }], "en")).toEqual([
      { type: "start", key: "new", lang: "en" },
      { type: "shot", key: "s1", lang: "en" },
    ]);
  });

  it("作品只有原文时不带", () => {
    expect(withContentLang([{ type: "ending", key: "s9" }], undefined)).toEqual([{ type: "ending", key: "s9" }]);
  });
});

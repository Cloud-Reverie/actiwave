import { describe, expect, it } from "vitest";
import type { PathReport, PathRow, PathSample } from "@actiwave/runtime-core";
import { changingVars, rowFilters, rowSteps, sampleText } from "./path-rows";

const row = (steps: string[], over: Partial<PathRow> = {}): PathRow => ({ storylineId: "main", by: "shot", steps, ways: 1, ends: [{ outcome: "ending", shot: "fin", ways: 1 }], vars: {}, samples: [], missed: [], ...over });
const pick = (label: string, shot: string, revisit = false): PathSample["choices"][number] => ({ kind: "option", storylineId: "main", shot, label, ...(revisit ? { revisit: true as const } : {}) });

describe("路径表的一行", () => {
  it("按分镜排的只写不一样的几幕,中间一样的收起来;按章排的写全", () => {
    const a = row(["s1", "s2", "s3", "x", "s4", "s5", "s6", "fin"]);
    const b = row(["s1", "s2", "s3", "y", "s4", "s5", "s6", "fin"]);
    expect(rowSteps(a, [a, b])).toEqual(["s1", null, "x", null, "fin"]);
    expect(rowSteps(a, [a])).toEqual(a.steps);
    const short = row(["s1", "s2", "x", "fin"]);
    expect(rowSteps(short, [short, row(["s1", "s2", "y", "fin"])])).toEqual(short.steps);
    const c = row(["a", "b", "e"], { by: "chapter" });
    expect(rowSteps(c, [c, row(["a", "d", "e"], { by: "chapter" })])).toEqual(["a", "b", "e"]);
  });

  it("具体选法:按章写,同一章的几个选择合在一起;选路页上挑的章不重复写", () => {
    const sample: PathSample = {
      choices: [{ kind: "chapter", storylineId: "main", chapter: "b", label: "森林" }, pick("陪他走到最后", "b1"), pick("问路", "b2", true), pick("念出船名", "c1")],
      vars: {}, outcome: "ending", shot: "fin",
    };
    const chapterOf = (s: string) => ({ b1: "海底森林", b2: "海底森林", c1: "沉船" })[s];
    expect(sampleText(sample, row([], { by: "chapter" }), chapterOf)).toBe("海底森林：陪他走到最后、问「问路」；沉船：念出船名");
    expect(sampleText(sample, row([]), chapterOf)).toBe("陪他走到最后 → 问「问路」 → 念出船名");
    expect(sampleText({ ...sample, choices: [] }, row([]), chapterOf)).toBe("没有要选的");
  });

  it("筛选:去过和没去过带条件的章;有走不到结局的单独一项;分不出来就不给", () => {
    const rows = [row(["a", "f", "e"], { by: "chapter" }), row(["a", "b", "e"], { by: "chapter" }), row(["a", "b"], { by: "chapter", ends: [{ outcome: "dead_end", shot: "b1", ways: 1 }] })];
    const report = { rows, stops: [{ storylineId: "main", chapter: "f", conditional: true }, { storylineId: "main", chapter: "b", conditional: false }] } as unknown as PathReport;
    expect(rowFilters(report, () => "图书室").map((f) => [f.label, f.count])).toEqual([["全部", 3], ["去过图书室", 1], ["没去图书室", 2], ["没走到结局", 1]]);
    expect(rowFilters({ rows: [rows[1]!], stops: [] } as unknown as PathReport, () => "")).toEqual([]);
  });

  it("从头到尾没变过的变量不列", () => {
    const rows = [row(["a"], { vars: { trust: { values: [0, 1], min: 0, max: 1 }, met: { values: [true] }, code: { values: ["x"] } } }), row(["b"], { vars: { trust: { values: [0], min: 0, max: 0 }, met: { values: [false] }, code: { values: ["x"] } } })];
    expect(changingVars(rows, ["trust", "met", "code"])).toEqual(["trust", "met"]);
  });
});

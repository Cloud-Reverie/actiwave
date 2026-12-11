import { describe, expect, it } from "vitest";
import type { LocalizationView } from "@actiwave/api";
import { groupUnits, parseCsv, planCsvImport, rowState, toCsv } from "./localization";

const unit = (key: string, source: string, extra: Partial<LocalizationView["units"][number]> = {}): LocalizationView["units"][number] => ({
  key,
  source,
  form: "sentence",
  group: { kind: "shot", id: "s1" },
  label: "旁白",
  value: null,
  status: "missing",
  ...extra,
});

const view = (units: LocalizationView["units"]): LocalizationView => ({
  lang: "en",
  languages: { source: "zh", targets: [{ lang: "en", live: false }] },
  units,
  media: [],
  counts: { total: units.length, done: 0, stale: 0, missing: units.length },
  orphans: [],
  assets: [],
});

describe("翻译页的译文表格与分组(ADR-074 第 3 期)", () => {
  it("导出再解析:逗号、引号、换行原样回来;分组标题从全部条目里取", () => {
    const v = view([
      unit("shot/s1/title", "灯下", { form: "label", label: "分镜标题", value: "Under the Lamps", status: "done", origin: "ai", reviewed: false }),
      unit("shot/s1/beat/b1/line/0", "他说:\"走吧,\n别回头。\"", { value: 'He said, "Go,\nno looking back."', status: "stale", origin: "human", reviewed: true }),
    ]);
    const rows = parseCsv(toCsv(v));
    expect(rows[0]).toEqual(["key", "位置", "原文", "译文", "状态"]);
    expect(rows[1]).toEqual(["shot/s1/title", "分镜 · 灯下 · 分镜标题", "灯下", "Under the Lamps", "AI 未校对"]);
    expect(rows[2]![2]).toBe("他说:\"走吧,\n别回头。\"");
    expect(rows[2]![3]).toBe('He said, "Go,\nno looking back."');
    expect(rows[2]![4]).toBe("原文已改");
    // 只筛出第二条时,分组标题仍是分镜名
    expect(groupUnits([v.units[1]!], v.units)[0]!.title).toBe("分镜 · 灯下");
  });

  it("导入:按 key 对齐;译文没动的、空的跳过;找不到的位置数出来;文件里的原文对不上记为原文已改", () => {
    const v = view([
      unit("a", "一", { value: "One", status: "done", origin: "ai", reviewed: false }),
      unit("b", "二"),
      unit("c", "三"),
      unit("d", "四", { value: "Four", status: "stale", origin: "ai", reviewed: false }),
    ]);
    const plan = planCsvImport(v, [
      ["译文", "key", "原文"],
      ["One", "a", "一"],
      ["Two", "b", "二"],
      ["", "c", "三"],
      ["Three", "gone", "删了"],
      ["Four", "d", "四"],
    ]);
    expect(plan).toEqual({
      entries: [{ key: "b", value: "Two", source: "二", origin: "human", reviewed: true }],
      changed: 0,
      unknown: 1,
      same: 2,
    });
    const old = planCsvImport(v, [
      ["key", "原文", "译文"],
      ["b", "旧的二", "Two"],
    ]);
    expect(old).toMatchObject({ changed: 1, entries: [{ key: "b", source: "旧的二" }] });
    expect(planCsvImport(v, [["key", "value"]])).toMatchObject({ error: expect.stringContaining("译文") });
  });

  it("行状态:没译、AI 未校对、已校对、原文已改、沿用上级语言", () => {
    expect(rowState({ status: "missing" })).toBe("missing");
    expect(rowState({ status: "done", origin: "ai", reviewed: false })).toBe("ai");
    expect(rowState({ status: "done", origin: "ai", reviewed: true })).toBe("reviewed");
    expect(rowState({ status: "done", origin: "human", reviewed: true })).toBe("reviewed");
    expect(rowState({ status: "stale", origin: "ai", reviewed: false })).toBe("stale");
    expect(rowState({ status: "done", from: "en" })).toBe("inherited");
  });
});

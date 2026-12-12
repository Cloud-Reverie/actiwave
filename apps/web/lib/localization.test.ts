import { describe, expect, it } from "vitest";
import type { LocalizationView } from "@actiwave/api";
import { groupUnits, parseCsv, planCsvImport, publishedLanguages, rowState, shotOwnUnits, shownText, toCsv, unitsUnder, voiceBlock, voiceState, voiceTodo } from "./localization";
import { l10nPrefix } from "@actiwave/dsl";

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
  speakers: [],
  voices: {},
  unsettled: 0,
});

describe("翻译页的译文表格与分组（ADR-074 第 3 期）", () => {
  it("导出再解析：逗号、引号、换行原样回来；分组标题从全部条目里取", () => {
    const v = view([
      unit("shot/s1/title", "灯下", { form: "label", label: "分镜标题", value: "Under the Lamps", status: "done", origin: "ai", reviewed: false }),
      unit("shot/s1/beat/b1/line/0", "他说：\"走吧，\n别回头。\"", { value: 'He said, "Go,\nno looking back."', status: "stale", origin: "human", reviewed: true }),
    ]);
    const rows = parseCsv(toCsv(v));
    expect(rows[0]).toEqual(["key", "位置", "原文", "译文", "状态"]);
    expect(rows[1]).toEqual(["shot/s1/title", "分镜 · 灯下 · 分镜标题", "灯下", "Under the Lamps", "AI 未校对"]);
    expect(rows[2]![2]).toBe("他说：\"走吧，\n别回头。\"");
    expect(rows[2]![3]).toBe('He said, "Go,\nno looking back."');
    expect(rows[2]![4]).toBe("原文已改");
    // 只筛出第二条时,分组标题仍是分镜名
    expect(groupUnits([v.units[1]!], v.units)[0]!.title).toBe("分镜 · 灯下");
  });

  it("导入：按 key 对齐；译文没动的、空的跳过；找不到的位置数出来；文件里的原文对不上记为原文已改", () => {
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

  it("行状态：没译、AI 未校对、已校对、原文已改、沿用上级语言", () => {
    expect(rowState({ status: "missing" })).toBe("missing");
    expect(rowState({ status: "done", origin: "ai", reviewed: false })).toBe("ai");
    expect(rowState({ status: "done", origin: "ai", reviewed: true })).toBe("reviewed");
    expect(rowState({ status: "done", origin: "human", reviewed: true })).toBe("reviewed");
    expect(rowState({ status: "stale", origin: "ai", reviewed: false })).toBe("stale");
    expect(rowState({ status: "done", from: "en" })).toBe("inherited");
  });
});

describe("翻译页的配音（ADR-074 第 4 期）", () => {
  const line = (n: number, extra: Partial<LocalizationView["units"][number]> = {}) =>
    unit(`shot/s1/beat/b1/line/${n}`, `第 ${n} 句`, { speaker: "@lin", who: "lin", value: `Line ${n}`, status: "done", ...extra });
  const v = {
    ...view([
      line(0),
      line(1, { voice: { assetId: "00000000-0000-4000-8000-000000000001", status: "ready", matches: true, url: "/a.mp3", ms: 1200 } }),
      line(2, { voice: { assetId: "00000000-0000-4000-8000-000000000002", status: "ready", matches: false, url: "/b.mp3" } }),
      line(3, { voice: { assetId: "00000000-0000-4000-8000-000000000003", status: "pending", matches: true, url: null } }),
      line(4, { voice: { assetId: "00000000-0000-4000-8000-000000000004", status: "failed", matches: true, url: null, error: "额度用完" } }),
      line(5, { value: null, status: "missing" }),
      line(6, { speaker: "路人", who: null }),
      line(7, { speaker: "@su", who: "su" }),
    ]),
    speakers: [
      { who: "lin", name: "林照", sourceVoice: "minimax:male-qn-jingying", lines: 7 },
      { who: "su", name: "苏绾", sourceVoice: null, lines: 1 },
    ],
    voices: { lin: "minimax:English_Trustworth_Man" },
  };

  it("状态：没配、可播、译文改过、生成中、失败", () => {
    expect(v.units.slice(0, 5).map(voiceState)).toEqual(["none", "ready", "stale", "pending", "failed"]);
  });

  it("不能配的原因：没译、临时说话人、说话人没选这种语言的音色", () => {
    expect(voiceBlock(v.units[0]!, v)).toBeNull();
    expect(voiceBlock(v.units[5]!, v)).toBe("先译好这句");
    expect(voiceBlock(v.units[6]!, v)).toContain("不是设定集里的人物");
    expect(voiceBlock(v.units[7]!, v)).toBe("先在「配音」一节给「苏绾」选英文音色");
  });

  it("要配的：没配、译文改过、失败的；生成中、能播、不能配的不算", () => {
    expect(voiceTodo(v).map((u) => u.key)).toEqual(["shot/s1/beat/b1/line/0", "shot/s1/beat/b1/line/2", "shot/s1/beat/b1/line/4"]);
  });
});

describe("就地编辑按对象取条目（ADR-074 第 6 期）", () => {
  const keys = [
    "shot/s1/title",
    "shot/s1/summary",
    "shot/s1/beat/b1/narration",
    "shot/s1/beat/b2/line/0",
    "shot/s1/beat/b2/line/1",
    "shot/s1/choice/c1/narration",
    "shot/s1/choice/c1/option/o1/label",
    "shot/s1/echo/0",
    "shot/s10/title",
    "entity/lin/name",
  ].map((key) => ({ key }));

  it("一拍、一张选择卡、一幕自己的条目；s1 不混进 s10", () => {
    expect(unitsUnder(keys, l10nPrefix.beat("s1", "b2")).map((u) => u.key)).toEqual(["shot/s1/beat/b2/line/0", "shot/s1/beat/b2/line/1"]);
    expect(unitsUnder(keys, l10nPrefix.choice("s1", "c1"))).toHaveLength(2);
    expect(shotOwnUnits(keys, "s1").map((u) => u.key)).toEqual(["shot/s1/title", "shot/s1/summary", "shot/s1/echo/0"]);
    expect(unitsUnder(keys, l10nPrefix.entity("lin")).map((u) => u.key)).toEqual(["entity/lin/name"]);
  });

  it("显示这种语言的文字：有译文用译文（引用显示成名字），没有用原文", () => {
    expect(shownText({ value: "@{Lin Zhao} waits." }, "林照等着。")).toEqual({ text: "Lin Zhao waits.", translated: true });
    expect(shownText({ value: null }, "林照等着。")).toEqual({ text: "林照等着。", translated: false });
    expect(shownText(undefined, "灯市")).toEqual({ text: "灯市", translated: false });
  });
});

describe("发布会带上哪些语言", () => {
  it("原文加上对玩家开放的语言，没开放的单列出来", () => {
    expect(publishedLanguages({ source: "zh", targets: [{ lang: "en", live: false }] })).toEqual({ included: ["zh"], hidden: ["en"] });
    expect(publishedLanguages({ source: "zh", targets: [{ lang: "en", live: true }] })).toEqual({ included: ["zh", "en"], hidden: [] });
    expect(publishedLanguages({ source: "zh", targets: [] })).toEqual({ included: ["zh"], hidden: [] });
  });
  it("没有语言设置（只有原文的旧作品）两边都空", () => {
    expect(publishedLanguages(null)).toEqual({ included: [], hidden: [] });
  });
});

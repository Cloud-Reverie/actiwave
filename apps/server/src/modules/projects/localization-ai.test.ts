import { describe, expect, it } from "vitest";
import type { LocalizationUnit } from "@actiwave/dsl";
import { acceptTranslations, aiTodo, AI_BATCH_CHARS, approxTokens, braceMentions, curlyQuotes, glossaryLines, limitText, nextBatch, planBatches, PROMPT_OVERHEAD_TOKENS, promptItems, repairMentions } from "./localization-ai";
import type { ResolvedText } from "./localization-layers";

const unit = (key: string, source: string, extra: Partial<LocalizationUnit> = {}): LocalizationUnit => ({
  key,
  source,
  form: "sentence",
  group: { kind: "shot", id: "s1" },
  label: "旁白",
  ...extra,
});
const name = (id: string, source: string) => unit(`entity/${id}/name`, source, { form: "label", max: 20, group: { kind: "codex", id }, label: "名字" });
const text = (value: string, extra: Partial<ResolvedText> & { origin?: "ai" | "human"; reviewed?: boolean } = {}): ResolvedText => ({
  value,
  status: extra.status ?? "done",
  lang: extra.lang ?? "en",
  from: "",
  row: { lang: extra.lang ?? "en", key: "", kind: "text", value, source: null, origin: extra.origin ?? "ai", reviewed: extra.reviewed ?? false },
});

describe("AI 翻译挑条目", () => {
  it("没译的、AI 译的原文改过且没确认的要译;人写的、确认过的、上一级语言的不动", () => {
    const units = [unit("a", "甲"), unit("b", "乙"), unit("c", "丙"), unit("d", "丁"), unit("e", "戊"), unit("f", "己")];
    const texts = new Map<string, ResolvedText>([
      ["b", text("B")],
      ["c", text("C", { status: "stale" })],
      ["d", text("D", { status: "stale", origin: "human" })],
      ["e", text("E", { status: "stale", reviewed: true })],
      ["f", text("F", { status: "stale", lang: "en" })],
    ]);
    expect(aiTodo(units, texts, "en-US").map((u) => u.key)).toEqual(["a"]);
    expect(aiTodo(units, texts, "en").map((u) => u.key)).toEqual(["a", "c", "f"]);
  });

  it("名字先译(作品名、名字、别称、临时说话人),之后按字数分批", () => {
    const units = [
      unit("work/title", "灯市", { form: "label", group: { kind: "work" } }),
      unit("x", "长".repeat(900)),
      name("e1", "林照"),
      unit("entity/e1/aliases", "阿照", { form: "list", group: { kind: "codex", id: "e1" } }),
      unit("speaker/路人", "路人", { form: "label", group: { kind: "speaker" } }),
      unit("y", "长".repeat(900)),
      unit("z", "短"),
    ];
    const first = nextBatch(units);
    expect(first.phase).toBe("names");
    expect(first.units.map((u) => u.key)).toEqual(["work/title", "entity/e1/name", "entity/e1/aliases", "speaker/路人"]);
    const rest = units.filter((u) => !first.units.includes(u));
    expect(nextBatch(rest)).toEqual({ phase: "text", units: [rest[0]] });
    expect(900 * 2).toBeGreaterThan(AI_BATCH_CHARS);
    // 单条超过上限也照样成一批(不会卡住)
    expect(nextBatch([unit("big", "长".repeat(AI_BATCH_CHARS + 10))]).units).toHaveLength(1);
  });
});

describe("AI 翻译的输入", () => {
  it("@ 引用写成 @{名字};上限按语言说清楚", () => {
    expect(braceMentions("@宫门 外，@林照 等在灯下")).toBe("@{宫门} 外，@{林照} 等在灯下");
    expect(limitText({ form: "label", max: 8 }, "en")).toBe("16 个字母以内");
    expect(limitText({ form: "list", max: 20 }, "en")).toBe("每行 40 个字母以内");
    expect(limitText({ form: "sentence", max: 40 }, "en")).toBe("120 个字符以内");
    expect(limitText({ form: "sentence", max: 40 }, "ja")).toBe("40 字以内");
    expect(limitText({ form: "sentence" }, "en")).toBeUndefined();
    expect(limitText({ form: "sentence", max: 2000 }, "en")).toBeUndefined();
    const items = promptItems([unit("a", "@林照 来了", { max: 40 })], "en", () => "分镜「灯下」· 旁白").split("\n").map((l) => JSON.parse(l));
    expect(items).toEqual([{ id: "1", where: "分镜「灯下」· 旁白", limit: "120 个字符以内", text: "@{林照} 来了" }]);
  });

  it("词表只列已译的名字,别称用 / 连起来", () => {
    const units = [name("e1", "林照"), unit("entity/e1/aliases", "阿照\n照哥", { form: "list", group: { kind: "codex", id: "e1" } }), name("e2", "宫门"), unit("a", "旁白")];
    const texts = new Map([
      ["entity/e1/name", text("Lin Zhao")],
      ["entity/e1/aliases", text("Zhao\nBrother Zhao")],
      ["a", text("Narration")],
    ]);
    expect(glossaryLines(units, texts)).toBe("林照 → Lin Zhao\n阿照 / 照哥 → Zhao / Brother Zhao");
  });
});

describe("收 AI 的译文", () => {
  const ids = new Map([
    ["林照", "e1"],
    ["Lin Zhao", "e1"],
    ["宫门", "e2"],
    ["Palace Gate", "e2"],
  ]);
  const resolve = (t: string) => ids.get(t);
  const names = new Map([
    ["e1", "Lin Zhao"],
    ["e2", "Palace Gate"],
  ]);

  it("按批内 id 对回;对不上、空的、重复的丢掉;别称去空行;直引号换弯引号", () => {
    const units = [unit("a", "甲"), unit("b", "乙"), unit("c", "阿照\n照哥", { form: "list" })];
    const got = acceptTranslations(
      units,
      { items: [{ id: "2", text: ' He said "go". ' }, { id: "1", text: "  " }, { id: "9", text: "x" }, { id: "2", text: "dup" }, { id: "3", text: "Zhao\n\n Brother Zhao " }] },
      (_u, v) => v,
    );
    expect(got.map((g) => [g.unit.key, g.value])).toEqual([
      ["b", "He said “go”."],
      ["c", "Zhao\nBrother Zhao"],
    ]);
    expect(curlyQuotes('"a" and "b"')).toBe("“a” and “b”");
  });

  it("漏写的引用补上:译文里出现了这个实体的名字就包成 @{名字};已经引用的不动", () => {
    const u = unit("a", "@宫门 外，@林照 等在灯下");
    expect(repairMentions(u, "Outside the Palace Gate, Lin Zhao waits.", resolve, (id) => names.get(id))).toBe("Outside the @{Palace Gate}, @{Lin Zhao} waits.");
    expect(repairMentions(u, "Outside @{宫门}, @{Lin Zhao} waits.", resolve, (id) => names.get(id))).toBe("Outside @{宫门}, @{Lin Zhao} waits.");
    expect(repairMentions(u, "Someone waits.", resolve, (id) => names.get(id))).toBe("Someone waits.");
    expect(repairMentions(unit("b", "没有引用"), "Lin Zhao", resolve, (id) => names.get(id))).toBe("Lin Zhao");
  });
});

describe("补翻的预估(小秘书确认卡,ADR-088)", () => {
  it("token 粗估:汉字按字、西文按字符", () => {
    expect(approxTokens("今晚有雾")).toBe(3);
    expect(approxTokens("Thick fog tonight.")).toBe(6);
  });

  it("按 nextBatch 的分批走一遍:名字一批,正文按字数分批;名字译完词表变长,后面每批都带上", () => {
    const units = [
      unit("work/title", "灯市", { form: "label", group: { kind: "work" } }),
      name("e1", "林照"),
      unit("x", "长".repeat(900)),
      unit("y", "短".repeat(300)),
      unit("z", "末"),
    ];
    const plan = planBatches(units, 0);
    expect(plan).toMatchObject({ count: 5, chars: 1205 });
    expect(plan.batches.map((b) => [b.phase, b.units, b.chars])).toEqual([["names", 2, 4], ["text", 1, 900], ["text", 2, 301]]);
    const [names, first] = plan.batches;
    expect(names!.inputTokens).toBeGreaterThan(PROMPT_OVERHEAD_TOKENS);
    // 词表进了后面的批:输入比只有条目时多
    expect(first!.inputTokens).toBeGreaterThan(PROMPT_OVERHEAD_TOKENS + approxTokens("长".repeat(900)) + 30);
    expect(first!.outputTokens).toBeGreaterThan(approxTokens("长".repeat(900)) * 2);
    expect(planBatches([], 100)).toEqual({ count: 0, chars: 0, batches: [] });
  });
});

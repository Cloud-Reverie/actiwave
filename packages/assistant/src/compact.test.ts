import { describe, expect, it } from "vitest";
import {
  compactionHead, contextTokens, planCompaction, shouldCompact, summaryOf, summaryRequest, tokensSince, viewHistory,
  type CompactionState, type HistoryRow,
} from "./compact";
import { autoCompactThreshold, compactThresholdProblem } from "./compact-limits";

const usage = (input: number, output = 100) => ({ input, output, cacheRead: 0, cacheWrite: 0, totalTokens: input + output });
const user = (seq: number, text: string, content = text): HistoryRow => ({ seq, role: "user", text, content: { role: "user", content, timestamp: seq } });
const call = (seq: number, name: string, opts: { thinking?: string; text?: string; input?: number; stop?: string } = {}): HistoryRow => ({
  seq, role: "assistant", text: opts.text ?? "",
  content: {
    role: "assistant", timestamp: seq, stopReason: opts.stop ?? "toolUse", usage: usage(opts.input ?? 0, opts.input ? 100 : 0),
    content: [
      ...(opts.thinking ? [{ type: "thinking", thinking: opts.thinking }] : []), ...(opts.text ? [{ type: "text", text: opts.text }] : []),
      { type: "toolCall", id: `c${seq}`, name, arguments: { shot: `s${seq}` } },
    ],
  },
});
const answer = (seq: number, text: string, input = 0): HistoryRow => ({
  seq, role: "assistant", text, content: { role: "assistant", timestamp: seq, stopReason: "stop", usage: usage(input, input ? 100 : 0), content: [{ type: "text", text }] },
});
const result = (seq: number, name: string, text: string, summary: string, isError = false): HistoryRow => ({
  seq, role: "toolResult", text: summary, content: { role: "toolResult", toolCallId: `c${seq - 1}`, toolName: name, isError, timestamp: seq, content: [{ type: "text", text }], details: { summary } },
});
const textAt = (m: Record<string, unknown>) => (typeof m.content === "string" ? m.content : (m.content as Array<{ text?: string }>).map((b) => b.text ?? "").join(""));
/** n 步读取,每步的结果 size 个字;之后一句回答 */
const reads = (from: number, n: number, size: number): HistoryRow[] =>
  Array.from({ length: n }, (_v, i) => [call(from + i * 2, "shot_get", { thinking: "想".repeat(50) }), result(from + 1 + i * 2, "shot_get", "字".repeat(size), `分镜 ${from + i * 2}`)]).flat();

describe("压缩阈值", () => {
  it("自动值是上下文长度的六成,最多 15 万;手填的要在 4 万到八成之间", () => {
    expect(autoCompactThreshold(1_000_000)).toBe(150_000);
    expect(autoCompactThreshold(128_000)).toBe(76_800);
    expect(compactThresholdProblem(150_000, 1_000_000)).toBeNull();
    expect(compactThresholdProblem(39_999, 1_000_000)).toContain("不能低于");
    expect(compactThresholdProblem(110_000, 128_000)).toContain("102400");
  });

  it("到阈值才压;压过之后要再涨一成才再压", () => {
    expect(shouldCompact(99_999, 100_000, 0, false)).toBe(false);
    expect(shouldCompact(100_000, 100_000, 0, false)).toBe(true);
    expect(shouldCompact(120_000, 100_000, 9_000, true)).toBe(false);
    expect(shouldCompact(120_000, 100_000, 10_000, true)).toBe(true);
  });
});

describe("现在有多长", () => {
  it("按最近一步报回来的用量加之后的消息;没有用量时估算;出错的回答不算", () => {
    const rows = [user(1, "你好"), call(2, "shot_get", { input: 5_000 }), result(3, "shot_get", "字".repeat(300), "分镜")];
    expect(contextTokens(rows, null, 1_000)).toBe(5_100 + 300);
    expect(contextTokens([user(1, "字".repeat(40))], null, 1_000)).toBe(1_040);
    expect(contextTokens([...rows, { ...answer(4, "半句", 90_000), content: { role: "assistant", stopReason: "error", usage: usage(90_000), content: [] } }], null, 1_000)).toBe(5_400);
  });

  it("刚压缩过:压缩之前的用量不算数,按压缩之后的长度加新消息", () => {
    const c: CompactionState = { seq: 3, trimSeq: 3, summarySeq: null, head: null, tokensAfter: 2_000 };
    const rows = [user(1, "你好"), call(2, "shot_get", { input: 90_000 }), result(3, "shot_get", "字", "分镜"), user(4, "字".repeat(10))];
    expect(contextTokens(rows, c, 1_000)).toBe(2_010);
    expect(tokensSince(rows, c)).toBe(10);
    expect(contextTokens([...rows, answer(5, "好", 3_000)], c, 1_000)).toBe(3_100);
  });
});

describe("第一层:清理旧的读取结果", () => {
  const rows = [user(1, "看看全片"), ...reads(2, 20, 5_000), answer(42, "看完了", 100_000), user(43, "改一下")];

  it("较早的读取结果换成一行、思考去掉,最近的留着;消息表不变,每次算出来一样", () => {
    const before = JSON.stringify(rows);
    const plan = planCompaction({ rows, current: null, tokens: 102_000, threshold: 100_000, overhead: 2_000 });
    expect(plan.trim).not.toBeNull();
    expect(plan.enough).toBe(true);
    const view = viewHistory(rows, plan.trim);
    expect(view).toHaveLength(rows.length);
    expect(textAt(view[2]!)).toBe("[较早的读取结果已清理:分镜 2。还要用的话重新读一次。]");
    expect(JSON.stringify(view[1])).not.toContain("想");
    expect(textAt(view[40]!)).toHaveLength(5_000);
    expect(JSON.stringify(viewHistory(rows, plan.trim))).toBe(JSON.stringify(view));
    expect(JSON.stringify(rows)).toBe(before);
    expect(plan.trim!.tokensAfter).toBeLessThan(40_000);
  });

  it("内核看到的用量是压缩之后的长度", () => {
    const { trim } = planCompaction({ rows, current: null, tokens: 102_000, threshold: 100_000, overhead: 2_000 });
    const totals = viewHistory(rows, trim).filter((m) => m.role === "assistant").map((m) => (m.usage as unknown as { totalTokens: number }).totalTokens);
    expect(totals.slice(0, -1).every((n) => n === 0)).toBe(true);
    expect(totals.at(-1)! + 3).toBe(trim!.tokensAfter);
  });

  it("写类工具的结果、出错的结果、这一问里读到的不清", () => {
    const mixed = [
      user(1, "改"), call(2, "shot_edit"), result(3, "shot_edit", "字".repeat(9_000), "改了"), call(4, "shot_get"), result(5, "shot_get", "错".repeat(9_000), "出错", true),
      ...reads(6, 3, 9_000), user(12, "再看一镜"), call(13, "shot_get"), result(14, "shot_get", "新".repeat(9_000), "最新"),
    ];
    const { trim } = planCompaction({ rows: mixed, current: null, tokens: 60_000, threshold: 50_000, overhead: 2_000 });
    const view = viewHistory(mixed, trim);
    expect(textAt(view[2]!)).toHaveLength(9_000);
    expect(textAt(view[4]!)).toHaveLength(9_000);
    expect(textAt(view[6]!)).toContain("已清理");
    expect(textAt(view[13]!)).toHaveLength(9_000);
    // 只有一问:读到的都留着,交给第二层
    const single = planCompaction({ rows: [user(1, "通读"), ...reads(2, 8, 9_000)], current: null, tokens: 74_000, threshold: 60_000, overhead: 2_000 });
    expect(single.trim).toBeNull();
    expect(single.summary!.rows.length).toBeGreaterThan(8);
  });
});

describe("第二层:压成摘要", () => {
  const chat = Array.from({ length: 40 }, (_v, i) => [user(i * 2 + 1, `第 ${i + 1} 句${"话".repeat(500)}`), answer(i * 2 + 2, "答".repeat(1_000))]).flat();

  it("清不出地方就压较早的部分,最近的原样留着,不从工具结果开头", () => {
    const rows = [...chat, user(81, "接着改"), ...reads(82, 1, 200)];
    const plan = planCompaction({ rows, current: null, tokens: 62_000, threshold: 60_000, overhead: 2_000 });
    expect(plan.enough).toBe(false);
    const { summarySeq, rows: covered } = plan.summary!;
    expect(covered[0]!.seq).toBe(1);
    expect(summarySeq).toBeGreaterThan(50);
    expect(summarySeq).toBeLessThan(81);
    const state = { seq: 83, trimSeq: 0, summarySeq, head: "摘要在此" };
    const view = viewHistory(rows, { ...state, tokensAfter: plan.tokensOf(state) });
    expect(view[0]).toMatchObject({ role: "user", content: "摘要在此" });
    expect(view[1]!.role).not.toBe("toolResult");
    expect(view.at(-1)).toMatchObject({ role: "toolResult" });
    expect(plan.tokensOf(state)).toBeLessThan(20_000);
  });

  it("最近一步自己就很长时整步留着", () => {
    const rows = [...chat, user(81, "接着改"), ...reads(82, 1, 50_000)];
    const plan = planCompaction({ rows, current: null, tokens: 112_000, threshold: 60_000, overhead: 2_000 });
    expect(plan.summary!.summarySeq).toBe(81);
  });

  it("只有一句话时没有可压的", () => {
    const plan = planCompaction({ rows: [user(1, "字".repeat(60_000))], current: null, tokens: 62_000, threshold: 60_000, overhead: 2_000 });
    expect(plan).toMatchObject({ trim: null, summary: null });
  });

  it("交给模型的那段:创作者的原话和状态更新、调用、读到的内容;作品上下文和思考不带", () => {
    const rows = [
      user(1, "把开头改短", "<work_context mode=\"full\">\n整份剧本\n</work_context>\n\n<status_update>\n上一批改动已应用\n</status_update>\n\n把开头改短"),
      call(2, "shot_get", { thinking: "琢磨", text: "我先看看" }), result(3, "shot_get", "很长的分镜内容", "分镜「雾夜」"), call(4, "shot_edit"), result(5, "shot_edit", "改好了第 1 拍", "改了 1 处"),
    ];
    const text = summaryRequest(rows, "之前说过要第二人称", 50_000);
    for (const has of ["<previous_summary>\n之前说过要第二人称", "上一批改动已应用", "把开头改短", "我先看看", "调用 shot_get", "分镜「雾夜」\n很长的分镜内容", "改好了第 1 拍"]) expect(text).toContain(has);
    for (const no of ["整份剧本", "琢磨"]) expect(text).not.toContain(no);
    // 放不下时读取结果只写读了什么
    const tight = summaryRequest([user(1, "通读"), ...reads(2, 5, 3_000)], null, 1_000);
    expect(tight).toContain("分镜 2");
    expect(tight).not.toContain("字字");
    const cut = summaryRequest(chat, "旧摘要", 10_000);
    expect(cut).toContain("省略了");
    expect(cut).toContain("旧摘要");
    expect(cut).toContain("第 40 句");
    expect(cut).not.toContain("第 1 句");
  });

  it("压缩消息带摘要、原话、作品、备忘和没应用的改动;接着压时摘要和更早的原话还在", () => {
    const first = compactionHead({ summary: "定了第二人称", rows: [user(1, "全用第二人称\n别用「他」"), answer(2, "好")], previous: null, workContext: "<work_context>剧本</work_context>", pending: ["- 雾夜 · 第 1 拍 · 台词"], memo: "<memo>备忘</memo>" });
    for (const has of ["<work_context>剧本", "<memo>备忘", "定了第二人称", "- 全用第二人称 别用「他」", "雾夜 · 第 1 拍 · 台词"]) expect(first).toContain(has);
    expect(summaryOf(first)).toBe("定了第二人称");
    const second = compactionHead({ summary: "合并后的摘要", rows: [user(5, "结尾再长一点")], previous: first, workContext: "新剧本", pending: [] });
    expect(summaryOf(second)).toBe("合并后的摘要");
    expect(second).toContain("- 全用第二人称 别用「他」\n- 结尾再长一点");
    expect(second).not.toContain("pending_changes");
  });
});

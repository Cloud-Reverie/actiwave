import { describe, expect, it } from "vitest";
import type { AssistantMessage, AssistantRun } from "@actiwave/api";
import { applyEvent, blocks, elapsed, groupTurns, inlines, isActive, mergeMessages, pageCue, replyTexts, startLive, toolRows, toolsLine } from "./assistant-view";

const msg = (seq: number, role: "user" | "assistant", extra: Partial<AssistantMessage> = {}): AssistantMessage => ({
  id: `00000000-0000-4000-8000-${String(seq).padStart(12, "0")}`,
  seq,
  runId: role === "assistant" ? "run-1" : null,
  role,
  text: `${role} ${seq}`,
  tools: [],
  failed: false,
  createdAt: "2026-12-19T10:00:00.000Z",
  ...extra,
});

const run = (extra: Partial<AssistantRun> = {}): AssistantRun => ({
  id: "run-1",
  threadId: "thread-1",
  status: "running",
  stopReason: null,
  error: null,
  steps: 0,
  modelKey: null,
  persona: "lan",
  chatMpt: 0,
  creationMpt: 0,
  costMilli: 0,
  usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
  createdAt: "2026-12-19T10:00:00.000Z",
  startedAt: "2026-12-19T10:00:00.000Z",
  finishedAt: null,
  ...extra,
});

describe("pageCue", () => {
  it("认得作品里的各个页面", () => {
    expect(pageCue("/create/projects/p1")).toBe("作品结构");
    expect(pageCue("/create/projects/p1/")).toBe("作品结构");
    expect(pageCue("/create/projects/p1/graph")).toBe("剧情分支");
    expect(pageCue("/create/projects/p1/graph/shot/s1")).toBe("分镜");
    expect(pageCue("/create/projects/p1/codex")).toBe("人物与场景");
    expect(pageCue("/create/projects/p1/translate")).toBe("翻译");
  });
  it("作品外、新建页、不认识的页面没有线索", () => {
    expect(pageCue("/create/projects/new")).toBeNull();
    expect(pageCue("/create/assets")).toBeNull();
    expect(pageCue("/create/projects/p1/unknown")).toBeNull();
    expect(pageCue(null)).toBeNull();
  });
});

describe("groupTurns / mergeMessages", () => {
  it("用户的一句话和之后的回答算一问,接着跑的几轮也算进去", () => {
    const turns = groupTurns([
      msg(3, "assistant", { runId: "run-2" }),
      msg(1, "user"),
      msg(2, "assistant"),
      msg(4, "user"),
      msg(5, "assistant", { runId: "run-3" }),
    ]);
    expect(turns.map((t) => [t.user?.seq ?? null, t.replies.map((r) => r.seq), t.runIds])).toEqual([
      [1, [2, 3], ["run-1", "run-2"]],
      [4, [5], ["run-3"]],
    ]);
  });
  it("开头没有用户消息时回答单独成一问", () => {
    const turns = groupTurns([msg(1, "assistant")]);
    expect(turns).toHaveLength(1);
    expect(turns[0]!.user).toBeNull();
  });
  it("库里的消息和事件流里的消息按 id 去重、按序号排", () => {
    const merged = mergeMessages([msg(1, "user"), msg(2, "assistant")], [msg(2, "assistant", { text: "流里的" }), msg(3, "assistant")]);
    expect(merged.map((m) => [m.seq, m.text])).toEqual([
      [1, "user 1"],
      [2, "assistant 2"],
      [3, "assistant 3"],
    ]);
  });
});

describe("applyEvent", () => {
  it("按序号去重,重连补发的旧事件不重复拼接", () => {
    let live = startLive(run());
    live = applyEvent(live, { seq: 1, type: "text", delta: "五个" });
    live = applyEvent(live, { seq: 2, type: "text", delta: "结局" });
    live = applyEvent(live, { seq: 2, type: "text", delta: "结局" });
    live = applyEvent(live, { seq: 1, type: "text", delta: "五个" });
    expect(live.text).toBe("五个结局");
    expect(live.after).toBe(2);
  });
  it("工具开始、结束,落库的助手消息清掉临时正文,end 带最终记录", () => {
    let live = startLive(run());
    live = applyEvent(live, { seq: 1, type: "step", step: 1 });
    live = applyEvent(live, { seq: 2, type: "tool_start", callId: "c1", name: "read_overview", label: "看作品概况" });
    expect(live.tools.c1).toMatchObject({ done: false, label: "看作品概况" });
    live = applyEvent(live, { seq: 3, type: "tool_end", callId: "c1", name: "read_overview", isError: false, summary: "12 个分镜" });
    expect(live.tools.c1).toMatchObject({ done: true, summary: "12 个分镜", label: "看作品概况" });
    live = applyEvent(live, { seq: 4, type: "text", delta: "答案" });
    live = applyEvent(live, { seq: 5, type: "message", message: msg(2, "assistant", { text: "答案" }) });
    expect(live.text).toBe("");
    expect(live.messages).toHaveLength(1);
    const final = run({ status: "completed", stopReason: "completed" });
    live = applyEvent(live, { seq: 6, type: "end", run: final });
    expect(live.final).toBe(final);
    expect(live.status).toBe("completed");
    expect(isActive(live.final)).toBe(false);
    expect(isActive(run({ status: "queued" }))).toBe(true);
  });
});

describe("toolRows / toolsLine", () => {
  it("落库的工具调用为准,实时状态补上进度", () => {
    const replies = [
      msg(2, "assistant", {
        text: "我先看一下。",
        tools: [
          { callId: "c1", name: "read_overview", label: "看作品概况", summary: "12 个分镜", isError: false },
          { callId: "c2", name: "search", label: "查找", summary: null, isError: false },
        ],
      }),
    ];
    const rows = toolRows(replies, { c2: { name: "search", label: "查找", done: true, isError: true, summary: "没找到" } });
    expect(rows.map((r) => [r.callId, r.done, r.isError, r.summary, r.note])).toEqual([
      ["c1", true, false, "12 个分镜", "我先看一下。"],
      ["c2", true, true, "没找到", null],
    ]);
    expect(toolsLine(rows)).toBe("读了 2 次:看作品概况、查找");
  });
  it("正文只取没有调用工具的几步", () => {
    const replies = [msg(2, "assistant", { text: "我先看一下。", tools: [{ callId: "c1", name: "x", label: "看", summary: "好", isError: false }] }), msg(3, "assistant", { text: "答案" }), msg(4, "assistant", { text: "  " })];
    expect(replyTexts(replies)).toEqual(["答案"]);
  });
  it("超过三种只列前三种", () => {
    const rows = ["甲", "乙", "丙", "丁", "甲"].map((label, i) => ({ callId: `c${i}`, name: "x", label, done: true, isError: false, summary: null, note: null }));
    expect(toolsLine(rows)).toBe("读了 5 次:甲、乙、丙 等");
  });
});

describe("blocks / inlines", () => {
  it("加粗和行内代码", () => {
    expect(inlines("**真相大白**:线索 `≥ 2`")).toEqual([
      { t: "strong", v: "真相大白" },
      { t: "text", v: ":线索 " },
      { t: "code", v: "≥ 2" },
    ]);
  });
  it("段落、标题、列表、表格", () => {
    const out = blocks(["# 沈砚线", "第一段", "接着一行", "", "- 甲", "- 乙", "1. 一", "2) 二", "| 结局 | 条件 |", "|---|---|", "| **真相大白** | 线索 ≥ 2 |", "", "收尾"].join("\n"));
    expect(out.map((b) => b.t)).toEqual(["h", "p", "ul", "ol", "table", "p"]);
    expect(out[1]).toEqual({ t: "p", v: [{ t: "text", v: "第一段\n接着一行" }] });
    const table = out[4] as Extract<(typeof out)[number], { t: "table" }>;
    expect(table.rows).toHaveLength(2);
    expect(table.head).toBe(true);
    expect((blocks("| 甲 | 乙 |\n| 丙 | 丁 |")[0] as typeof table).head).toBe(false);
    expect(table.rows[1]![0]).toEqual([{ t: "strong", v: "真相大白" }]);
  });
  it("不解析 HTML", () => {
    expect(blocks("<b>x</b>")).toEqual([{ t: "p", v: [{ t: "text", v: "<b>x</b>" }] }]);
  });
});

describe("elapsed", () => {
  it("秒和分秒", () => {
    const from = "2026-12-19T10:00:00.000Z";
    const at = (s: number) => new Date(from).getTime() + s * 1000;
    expect(elapsed(from, at(12))).toBe("12 秒");
    expect(elapsed(from, at(125))).toBe("2 分 05 秒");
    expect(elapsed(null)).toBe("");
  });
});

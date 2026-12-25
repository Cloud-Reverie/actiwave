import { describe, expect, it } from "vitest";
import type { AssistantActionProposal, AssistantActionState, AssistantChange, AssistantChangeset, AssistantMessage, AssistantRun, MediaProposal, TranslateProposal } from "@actiwave/api";
import {
  ACTION_PILL, actionCardsOf, actionPhase, actionResultText, actionStateOf, applyEvent, askOf, blocks, cardStatus, cardsByTurn, batchSummary, changeLabel, changeLines, elapsed,
  compactedTurns, foldsAtFirst, groupChanges, groupSummary, groupTurns, inlines, isActive, isRemovalItem, latestActionCalls, memoLines, memoProblem, mergeChangesets, mergeMessages, pageCue,
  mediaResultText, mediaRows, mediaScopeText, promptsKeptText, promptsResultText, promptsWhyText, replyTexts, splitSources, startLive, toolRows, toolsLine,
} from "./assistant-view";
import { mediaAsks, mediaTotals } from "@actiwave/api";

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
  personaName: "小澜",
  action: null,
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
    expect(pageCue("/create/projects/p1/graph")).toBe("剧情");
    expect(pageCue("/create/projects/p1/route")).toBe("章节路线");
    expect(pageCue("/create/projects/p1/graph/shot/s1")).toBe("分镜");
    expect(pageCue("/create/projects/p1/codex")).toBe("人物与场景");
    expect(pageCue("/create/projects/p1/translate")).toBe("翻译");
  });
  it("认得作品外的页面和 Wiki", () => {
    expect(pageCue("/create/projects")).toBe("我的作品");
    expect(pageCue("/create/new")).toBe("新建作品");
    expect(pageCue("/create/projects/new")).toBe("新建作品");
    expect(pageCue("/create/assets")).toBe("资产库");
    expect(pageCue("/wiki")).toBe("凌波 Wiki");
    expect(pageCue("/wiki/first-frame")).toBe("Wiki「首帧」");
  });
  it("不认识的页面没有线索", () => {
    expect(pageCue("/create/projects/p1/unknown")).toBeNull();
    expect(pageCue("/wiki/no-such-article")).toBeNull();
    expect(pageCue("/account")).toBeNull();
    expect(pageCue(null)).toBeNull();
  });
});

describe("splitSources", () => {
  it("把「出自 Wiki」那一行换成文章", () => {
    const { text, sources } = splitSources("先出首帧。\n\n出自 Wiki:《首帧》《批量出首帧、挑图》《首帧》");
    expect(text).toBe("先出首帧。");
    expect(sources.map((s) => s.slug)).toEqual(["first-frame", "first-frames"]);
  });
  it("认不出的标题不显示,那一行照样拿掉", () => {
    expect(splitSources("好的。\n出自 Wiki：《没有这一篇》")).toEqual({ text: "好的。", sources: [] });
  });
  it("流式显示时写到一半也先拿掉;正文里提到 Wiki 的不动", () => {
    expect(splitSources("好的。\n出自 Wiki:《首").text).toBe("好的。");
    expect(splitSources("这句话出自 Wiki 吗?不是。")).toEqual({ text: "这句话出自 Wiki 吗?不是。", sources: [] });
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

describe("整理对话(ADR-093)", () => {
  it("正在整理、整理完;只清读取结果的不标,压成摘要的标在发生的那一问", () => {
    let live = startLive(run());
    live = applyEvent(live, { seq: 1, type: "compact", running: true, compaction: null });
    expect(live.compacting).toBe(true);
    live = applyEvent(live, { seq: 2, type: "compact", running: false, compaction: null });
    expect(live).toMatchObject({ compacting: false, compactions: [] });
    live = applyEvent(live, { seq: 3, type: "compact", running: false, compaction: { id: "k1", seq: 5 } });
    const turns = groupTurns([msg(1, "user"), msg(2, "assistant"), msg(3, "user"), msg(4, "assistant"), msg(6, "assistant"), msg(7, "user")]);
    expect([...compactedTurns(turns, live.compactions)]).toEqual([turns[1]!.key]);
    expect(compactedTurns([], live.compactions).size).toBe(0);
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
  it("翻过 Wiki 的单独说:有没有看作品、有没有找到", () => {
    const row = (name: string, summary: string | null = null) => ({ callId: name, name, label: name, done: true, isError: false, summary, note: null });
    expect(toolsLine([row("wiki_search", "《首帧》")])).toBe("查了 Wiki");
    expect(toolsLine([row("read_overview"), row("wiki_search", "《首帧》")])).toBe("查了 Wiki 和这部作品");
    expect(toolsLine([row("wiki_search", "没有找到和「退款」有关的内容"), row("wiki_miss", "怎么退款")])).toBe("查了 Wiki，Wiki 里没有找到相关内容");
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

const change = (id: string, extra: Partial<AssistantChange> = {}): AssistantChange => ({
  id,
  group: { res: "shot", id: "light", title: "夜里点灯" },
  where: "第 1 拍 · 老周",
  field: "台词",
  kind: "set",
  before: "今晚有雾。",
  after: "雾大了。",
  notes: [],
  state: "pending",
  current: null,
  reason: null,
  ...extra,
});

const changeset = (extra: Partial<AssistantChangeset> = {}): AssistantChangeset => ({
  id: "cs-1",
  threadId: "thread-1",
  runId: "run-1",
  status: "pending",
  items: [change("c1")],
  issues: [],
  undoable: false,
  auto: false,
  createdAt: "2026-12-19T10:00:00.000Z",
  appliedAt: null,
  undoneAt: null,
  ...extra,
});

describe("改动卡片", () => {
  it("事件流推来的卡片替换库里同一批;新的一批排在后面", () => {
    const stored = [changeset({ id: "a", createdAt: "2026-12-19T09:00:00.000Z", status: "applied" }), changeset({ id: "b" })];
    const live = changeset({ id: "b", items: [change("c1"), change("c2")] });
    expect(mergeChangesets(stored, live).map((c) => [c.id, c.items.length])).toEqual([["a", 1], ["b", 2]]);
    expect(mergeChangesets(stored, null)).toBe(stored);
    let state = startLive(run());
    state = applyEvent(state, { seq: 1, type: "changeset", changeset: live });
    expect(state.changeset).toBe(live);
  });

  it("卡片挂在最后改到它的那一问下面;找不到的挂在最后一问", () => {
    const turns = groupTurns([msg(1, "user", { runId: "run-1" }), msg(2, "assistant"), msg(3, "user", { runId: "run-2" }), msg(4, "assistant", { runId: "run-2" })]);
    const byTurn = cardsByTurn(turns, [changeset({ id: "a", runId: "run-1" }), changeset({ id: "b", runId: "run-9" })]);
    expect(byTurn.get(turns[0]!.key)!.map((c) => c.id)).toEqual(["a"]);
    expect(byTurn.get(turns[1]!.key)!.map((c) => c.id)).toEqual(["b"]);
  });

  it("按资源分组;已应用的一组收成一行", () => {
    const items = [change("c1"), change("c2", { group: { res: "codex", id: "ent_1", title: "老周" }, where: "老周", field: "简介" }), change("c3", { field: "情节描述", where: "第 1 拍" }), change("c4")];
    const groups = groupChanges(items);
    expect(groups.map((g) => [g.res, g.title, g.items.map((i) => i.id)])).toEqual([["shot", "夜里点灯", ["c1", "c3", "c4"]], ["codex", "老周", ["c2"]]]);
    expect(groupSummary(groups[0]!.items)).toBe("台词、情节描述 · 3 处");
    expect(groupSummary(groups[1]!.items)).toBe("简介");
    expect(changeLabel(items[0]!)).toBe("第 1 拍 · 老周 · 台词");
    expect(changeLabel(change("x", { where: "夜里点灯", field: "标题" }))).toBe("标题");
  });

  it("项数多或者字数多的一批先收起来;只有一组的不收", () => {
    const of = (n: number, after: string) => Array.from({ length: n }, (_, i) => ({ items: [change(`c${i}`, { before: null, after })] }));
    expect(foldsAtFirst(of(3, "一段提示词".repeat(120)))).toBe(false);
    expect(foldsAtFirst(of(14, "一段提示词".repeat(120)))).toBe(true);
    expect(foldsAtFirst(of(31, "7 秒"))).toBe(true);
    expect(foldsAtFirst([{ items: of(31, "7 秒").flatMap((g) => g.items) }])).toBe(false);
  });

  it("设置类的项写成一行,同一镜里改法一样的几拍合成一行;文字类的项照旧", () => {
    const beat = (id: string, n: number, extra: Partial<AssistantChange> = {}) => change(id, { where: `第 ${n} 拍`, field: "时长", before: "6 秒", after: "5 秒", notes: ["提示词会标「剧本已改」"], ...extra });
    const lines = changeLines([
      beat("c1", 1), beat("c2", 2), beat("c3", 3, { before: "4 秒" }), beat("c4", 4), beat("c5", 5), beat("c6", 6),
      change("c7", { where: "这一镜", field: "配乐", before: null, after: "雨夜.mp3", notes: [] }),
      change("c8"),
    ]);
    expect(lines.map((l) => (l.kind === "item" ? l.item.id : [l.label, l.before, l.after]))).toEqual([
      ["第 1、2、4–6 拍 · 时长", "6 秒", "5 秒"], ["第 3 拍 · 时长", "4 秒", "5 秒"], ["配乐", "未设置", "雨夜.mp3"], "c8",
    ]);
    expect(lines[0]).toMatchObject({ notes: ["提示词会标「剧本已改」"], voice: null });
    const voice = change("v1", { group: { res: "codex", id: "ent_1", title: "老周" }, where: "老周", field: "配音音色", before: null, after: "男声 · 沉稳高管", voice: "minimax:x", notes: [] });
    const narrator = change("v2", { group: { res: "project", id: "project", title: "作品信息" }, where: "旁白", field: "旁白音色", before: "旁白 · 播报男声", after: null, notes: [] });
    expect(changeLines([voice, narrator])).toEqual([
      expect.objectContaining({ label: "配音音色", voice: "minimax:x" }), expect.objectContaining({ label: "旁白音色", after: "不设置", voice: null }),
    ]);
  });

  it("一大批改动的小结:改成同一个值的写出值,不一样的只写有几处", () => {
    const set = (id: string, field: string, after: string | null) => change(id, { field, before: "x", after });
    expect(batchSummary([set("c1", "时长", "7 秒"), set("c2", "时长", "7 秒"), set("c3", "过渡", "硬切"), set("c4", "配乐", null), set("c5", "镜位", "近景"), set("c6", "镜位", "特写")]))
      .toBe("时长改成 7 秒（2 处）、过渡改成硬切（1 处）、配乐清掉（1 处）、镜位（2 处）");
  });

  it("右上角的状态:待确认、冲突、已应用、撤销到一半、已撤销、未应用(和小秘书区的叫法一致)", () => {
    const at = () => "03:24";
    expect(cardStatus(changeset(), at)).toEqual({ label: "待确认", tone: "pending" });
    expect(cardStatus(changeset({ items: [change("c1", { state: "conflict" }), change("c2")] }), at)).toEqual({ label: "1 项冲突", tone: "danger" });
    expect(cardStatus(changeset({ status: "applied", appliedAt: "2026-12-19T10:00:00.000Z" }), at)).toEqual({ label: "已应用 03:24", tone: "applied" });
    expect(cardStatus(changeset({ status: "applied", items: [change("c1", { state: "undone" }), change("c2", { state: "undo_conflict" })] }), at)).toEqual({ label: "已撤销 1 项", tone: "muted" });
    expect(cardStatus(changeset({ status: "undone" }), at).label).toBe("已撤销");
    expect(cardStatus(changeset({ status: "discarded" }), at).label).toBe("未应用");
  });

  it("进度里改过的单独计数;提问不进进度,单独出卡片", () => {
    const replies = [
      msg(2, "assistant", {
        tools: [
          { callId: "c1", name: "shot_get", label: "看分镜", summary: "好", isError: false },
          { callId: "c2", name: "shot_edit", label: "改分镜", summary: "暂存了 1 处", isError: false },
          { callId: "c3", name: "ask_user", label: "问你", summary: "问你:改哪句", isError: false, ask: { question: "改哪句?", options: ["第一句", "第二句"] } },
        ],
      }),
    ];
    const rows = toolRows(replies);
    expect(rows.map((r) => r.callId)).toEqual(["c1", "c2"]);
    expect(toolsLine(rows)).toBe("读了 1 次、改了 1 次:看分镜、改分镜");
    expect(askOf(replies)).toEqual({ question: "改哪句?", options: ["第一句", "第二句"] });
    expect(askOf([msg(3, "assistant")])).toBeNull();
  });
});

describe("第二期:删除标记、直接应用", () => {
  it("删掉条目、分镜、剧情线节点、章节、变量、连线单独标出;分镜里删一句不算", () => {
    expect(isRemovalItem(change("a", { kind: "remove", group: { res: "codex", id: "ent_1", title: "老周" } }))).toBe(true);
    expect(isRemovalItem(change("b", { kind: "remove", group: { res: "graph", id: "main", title: "主线" } }))).toBe(true);
    expect(isRemovalItem(change("c", { kind: "delete", group: { res: "project", id: "project", title: "雾都疑云" } }))).toBe(true);
    expect(isRemovalItem(change("d", { kind: "delete", group: { res: "graph", id: "main", title: "主线" } }))).toBe(true);
    expect(isRemovalItem(change("e", { kind: "delete" }))).toBe(false);
    expect(isRemovalItem(change("f"))).toBe(false);
  });

  it("直接应用写入的卡片标「已直接应用」", () => {
    expect(cardStatus(changeset({ status: "applied", auto: true, appliedAt: "2026-12-19T10:00:00.000Z" }), () => "03:24")).toEqual({ label: "已直接应用 03:24", tone: "applied" });
  });

  it("备忘一行一条:去空行,最多 20 条、每条 100 字", () => {
    expect(memoLines(" 全篇用第二人称 \n\n女主不带语气词\n")).toEqual(["全篇用第二人称", "女主不带语气词"]);
    expect(memoProblem("一\n二")).toBeNull();
    expect(memoProblem(Array.from({ length: 21 }, (_, i) => `第${i}条`).join("\n"))).toBe("最多 20 条,现在有 21 条");
    expect(memoProblem(`短\n${"长".repeat(101)}`)).toBe("第 2 条超过了 100 字");
  });
});

describe("第二期:确认卡(补翻)", () => {
  const proposal = (extra: Partial<TranslateProposal> = {}): TranslateProposal => ({
    kind: "l10n_translate",
    lang: "en",
    langName: "英语",
    count: 120,
    chars: 3400,
    batches: 3,
    estimateMpt: 4200,
    pool: { name: "创作池", balanceMpt: 500000 },
    short: false,
    ...extra,
  });
  const state = (extra: Partial<AssistantActionState> = {}): AssistantActionState => ({
    callId: "t1",
    kind: "l10n_translate",
    lang: "en",
    media: null,
    progress: null,
    status: "running",
    runId: "00000000-0000-4000-8000-000000000009",
    total: 120,
    done: 40,
    remaining: 80,
    issues: 0,
    spentMpt: 1500,
    error: null,
    ...extra,
  });
  const pts = (mpt: number) => `${mpt / 1000} 点`;

  it("工具结果带的确认卡进 toolRows;出错的不出卡;事件流里的也认", () => {
    const replies = [
      msg(2, "assistant", {
        tools: [
          { callId: "t1", name: "l10n_translate", label: "批量补翻", summary: "出了确认卡", isError: false, action: proposal() },
          { callId: "t2", name: "l10n_translate", label: "批量补翻", summary: "没有可补的", isError: true, action: null },
        ],
      }),
    ];
    expect(actionCardsOf(toolRows(replies)).map((c) => [c.callId, c.proposal.kind === "l10n_translate" && c.proposal.count])).toEqual([["t1", 120]]);
    expect(toolsLine(toolRows(replies))).toBe("读了 1 次、出了 1 张确认卡:批量补翻");
    let live = startLive(run());
    live = applyEvent(live, { seq: 1, type: "tool_start", callId: "t3", name: "l10n_translate", label: "批量补翻" });
    live = applyEvent(live, { seq: 2, type: "tool_end", callId: "t3", name: "l10n_translate", isError: false, summary: "出了确认卡", action: proposal({ lang: "ja" }) });
    const liveRows = toolRows([msg(3, "assistant", { tools: [{ callId: "t3", name: "l10n_translate", label: "批量补翻", summary: null, isError: false }] })], live.tools);
    expect(actionCardsOf(liveRows).map((c) => c.proposal.kind === "l10n_translate" && c.proposal.lang)).toEqual(["ja"]);
  });

  it("动作轮的进度事件:正在跑的优先,其次是对话详情里的", () => {
    let live = startLive(run({ action: { kind: "l10n_translate", callId: "t1", lang: "en", media: null } }));
    live = applyEvent(live, { seq: 1, type: "action", action: state({ done: 80 }) });
    expect(live.action?.done).toBe(80);
    const stored = [state({ callId: "t0", status: "done" }), state({ done: 40 })];
    expect(actionStateOf("t1", stored, live.action)?.done).toBe(80);
    expect(actionStateOf("t0", stored, live.action)?.status).toBe("done");
    expect(actionStateOf("t9", stored, null)).toBeNull();
  });

  it("没有记录的卡:最后一问里是等你确认,否则已过期;同一问里同样的卡只有后一张算数", () => {
    expect(actionPhase(null, true)).toBe("awaiting");
    expect(actionPhase(null, false)).toBe("expired");
    expect(actionPhase(state({ status: "queued" }), false)).toBe("running");
    expect(actionPhase(state({ status: "declined" }), true)).toBe("declined");
    expect(ACTION_PILL.running.label).toBe("翻译中");
    const cards = [
      { callId: "a", proposal: proposal() },
      { callId: "b", proposal: proposal({ lang: "ja" }) },
      { callId: "c", proposal: proposal() },
    ];
    expect([...latestActionCalls(cards)].sort()).toEqual(["b", "c"]);
  });

  it("进度和结果的一句话", () => {
    expect(actionResultText(state(), "英语", pts)).toBe("已译 40 / 120 条 · 花了 1.5 点");
    expect(actionResultText(state({ total: null }), "英语", pts)).toBe("正在准备…");
    expect(actionResultText(state({ done: 0, spentMpt: 0 }), "英语", pts)).toBe("已译 0 / 120 条");
    expect(actionResultText(state({ status: "stopped", done: 0, remaining: 120, spentMpt: 0 }), "英语", pts)).toBe("已停止:译了 0 条,还剩 120 条。已译的都留着。没花点数。");
    expect(actionResultText(state({ status: "done", done: 120, remaining: 0, issues: 2 }), "英语", pts)).toBe("英语译文补齐了:译了 120 条,其中 2 条有提醒。花了 1.5 点。");
    expect(actionResultText(state({ status: "done", done: 118, remaining: 2 }), "英语", pts)).toBe("译了 118 条,还有 2 条没译成(可以再让小秘书补一次)。花了 1.5 点。");
    expect(actionResultText(state({ status: "stopped" }), "英语", pts)).toBe("已停止:译了 40 条,还剩 80 条。已译的都留着。花了 1.5 点。");
    expect(actionResultText(state({ status: "failed", error: "额度不够" }), "英语", pts)).toBe("出错了:额度不够。已译的 40 条留着。花了 1.5 点。");
    expect(actionResultText(state({ status: "interrupted" }), "英语", pts)).toContain("被服务更新打断了");
  });
});

describe("第三期:生成卡(ADR-089)", () => {
  const item = (beatId: string, category: MediaProposal["items"][number]["category"], estimateMpt: number | null = 1000) => ({
    shotId: "s1", beatId, label: `「夜里点灯」第 ${beatId} 拍`, category, amount: 6, estimateListMpt: estimateMpt, estimateMpt,
  });
  const card = (extra: Partial<MediaProposal> = {}): MediaProposal => ({
    kind: "media_generate", media: "video", shots: [{ id: "s1", title: "夜里点灯" }],
    items: [item("1", "go"), item("2", "noImage"), item("3", "blocked", null)], answers: {},
    count: 1, estimateMpt: 1000, pool: { name: "创作池", balanceMpt: 50000 }, short: false, pending: false, ...extra,
  });
  const state = (extra: Partial<AssistantActionState> = {}): AssistantActionState => ({
    callId: "m1", kind: "media_generate", lang: null, media: "video", status: "done", runId: "00000000-0000-4000-8000-000000000009",
    total: 2, done: 0, remaining: 1, issues: 0, progress: { ready: 1, failed: 0, pending: 1, written: 0, changed: 0 }, spentMpt: 4000, error: null, ...extra,
  });
  const pts = (mpt: number) => `${mpt / 1000} 点`;

  it("按卡上的回答合计;同几镜的同一种生成卡只有后一张算数,出首帧和视频各算各的", () => {
    expect(mediaTotals(card().items, {})).toEqual({ count: 1, amount: 6, estimateMpt: 1000 });
    expect(mediaTotals(card().items, { noImage: "go" })).toEqual({ count: 2, amount: 12, estimateMpt: 2000 });
    expect(mediaAsks(card().items)).toEqual(["noImage"]);
    const cards = [
      { callId: "a", proposal: card() },
      { callId: "b", proposal: card({ media: "frame" }) },
      { callId: "c", proposal: card() },
      { callId: "d", proposal: card({ shots: [{ id: "s2", title: "天亮" }] }) },
    ];
    expect([...latestActionCalls(cards)].sort()).toEqual(["b", "c", "d"]);
  });

  it("受理之后的一句话:生成中、都结束了、配音写回、没受理、都跳过了", () => {
    expect(mediaResultText(state(), "video", pts)).toBe("受理了 2 个任务,跳过 1 拍:出好 1 个,还有 1 个在生成。目前记在这次名下 4 点。");
    expect(mediaResultText(state({ progress: { ready: 2, failed: 0, pending: 0, written: 0, changed: 0 } }), "frame", pts))
      .toBe("受理了 2 个任务,跳过 1 拍,都结束了:出好 2 个。到分镜页各拍的首帧节点上挑用哪张。目前记在这次名下 4 点。");
    expect(mediaResultText(state({ media: "voice", remaining: 0, progress: { ready: 2, failed: 0, pending: 0, written: 1, changed: 1 } }), "voice", pts))
      .toBe("受理了 2 个任务,都结束了:出好 2 个。已写回台词 1 句,1 句生成好时台词已经改了,没写回(音频在素材库里)。目前记在这次名下 4 点。");
    expect(mediaResultText(state({ status: "failed", total: null, progress: null, error: "额度不够" }), "video", pts)).toBe("没有受理:额度不够。没有生成,也没扣点数。");
    expect(mediaResultText(state({ total: 0, progress: null, spentMpt: 0 }), "video", pts)).toBe("按你选的,这次没有要生成的拍(都跳过了),没扣点数。");
    expect(mediaResultText(state({ status: "running", total: null, progress: null }), "video", pts)).toBe("正在受理…");
  });
  it("已经有的、正在出的合成一句,不逐条列;标题写一镜的名字、几镜或几个人物(ADR-096)", () => {
    const items = [item("1", "go"), { ...item("2", "done", null), message: "已经有首帧" }, { ...item("3", "done", null), message: "正在出图" }, { ...item("4", "done", null), message: "已经有首帧" }];
    const r = mediaRows({ media: "frame", items });
    expect(r.rows.map((i) => i.beatId)).toEqual(["1"]);
    expect(r.rest).toBe("另有 2 拍已经有首帧、1 拍正在出图，不重复生成。");
    expect(mediaRows({ media: "frame", items: [item("1", "go")] }).rest).toBe("");
    expect(mediaScopeText({ media: "video", shots: [{ id: "a", title: "点灯" }] })).toBe("「点灯」");
    expect(mediaScopeText({ media: "video", shots: [{ id: "a", title: "点灯" }, { id: "b", title: "天亮" }] })).toBe("2 镜");
    expect(mediaScopeText({ media: "anchor", shots: [], entities: [{ id: "a", name: "老周" }, { id: "b", name: "小满" }] })).toBe("2 个人物");
  });
  it("定妆照、设定图受理后说清楚去哪里换(ADR-098)", () => {
    const done = { ready: 2, failed: 0, pending: 0, written: 0, changed: 0 };
    expect(mediaResultText(state({ media: "anchor", remaining: 1, progress: done }), "anchor", pts))
      .toBe("受理了 2 个任务,跳过 1 个人物,都结束了:出好 2 个。先出好的已经用上，想换到「人物与场景」点图挑。目前记在这次名下 4 点。");
    expect(mediaResultText(state({ media: "imageset", total: 0, progress: null, spentMpt: 0 }), "imageset", pts)).toBe("按你选的,这次没有要生成的条目(都跳过了),没扣点数。");
  });
  it("进度那一行:生成卡算确认卡,没出卡的算读;改画布板算改", () => {
    const row = (callId: string, name: string, label: string, action: MediaProposal | null) =>
      ({ callId, name, label, done: true, isError: false, summary: "好", note: null, action });
    expect(toolsLine([
      row("1", "shot_get", "看分镜", null),
      row("2", "shot_board_edit", "改画布板", null),
      row("3", "media_generate", "生成图片、视频或配音", card()),
      row("4", "media_generate", "生成图片、视频或配音", null),
    ])).toBe("读了 2 次、改了 1 次、出了 1 张确认卡:看分镜、改画布板、生成图片、视频或配音");
  });
});

describe("批量写提示词的卡(ADR-096)", () => {
  const pts = (mpt: number) => `${mpt / 1000} 点`;
  const state = (extra: Partial<AssistantActionState> = {}): AssistantActionState => ({
    callId: "p1", kind: "prompts_write", lang: null, media: null, status: "done", runId: "00000000-0000-4000-8000-00000000000a",
    total: 12, done: 12, remaining: 0, issues: 0, progress: null, spentMpt: 3000, error: null, ...extra,
  });
  it("卡上写为什么要写、哪些不动", () => {
    const beat = (why: "none" | "stale" | "redo") => ({ shotId: "s", beatId: why, label: "", why });
    expect(promptsWhyText({ beats: [beat("none"), beat("none"), beat("stale")] })).toBe("2 拍还没有 · 1 拍写好后剧本又改过");
    expect(promptsWhyText({ beats: [beat("redo")] })).toBe("1 拍重写");
    expect(promptsKeptText({ own: 2, fresh: 3 })).toBe("另有 2 拍是你自己写的、3 拍已由 AI 写好，保持不变。");
    expect(promptsKeptText({ own: 0, fresh: 0 })).toBe("");
  });
  it("结果一句话:写完、没写完、停止、一拍都没写成", () => {
    expect(promptsResultText(state({ status: "running", done: 5, remaining: 7 }), pts)).toBe("已写 5 / 12 拍 · 花了 3 点");
    expect(promptsResultText(state(), pts)).toBe("写好 12 拍，已放进改动卡片，应用后写进作品。花了 3 点。");
    expect(promptsResultText(state({ done: 5, remaining: 7, error: "点数不够" }), pts)).toBe("写好 5 拍，已放进改动卡片，还有 7 拍没写（点数不够）。要接着写，跟小秘书说一声，只会写剩下的。花了 3 点。");
    expect(promptsResultText(state({ status: "stopped", done: 1, remaining: 11 }), pts)).toMatch(/^已停止：写好 1 拍/);
    expect(promptsResultText(state({ status: "failed", done: 0, remaining: 12, spentMpt: 0, error: "渠道没响应" }), pts)).toBe("出错了：渠道没响应。没有写成。没花点数。");
    expect(promptsResultText(state({ done: 0, remaining: 0, spentMpt: 0 }), pts)).toBe("这些拍已经不用写了。没花点数。");
  });
  it("出确认卡的那一步说的话算回答,不收进读取进度;别的工具之前的过渡话照旧收起", () => {
    const action: AssistantActionProposal = { kind: "prompts_write", shots: [], beats: [], own: 0, fresh: 0, count: 1, estimateMpt: 1, pool: null, short: false };
    const read = msg(2, "assistant", { text: "先看一下", tools: [{ callId: "r1", name: "shot_get", label: "看分镜", summary: "ok", isError: false }] as never });
    const card = msg(3, "assistant", { text: "先写提示词，后面还有定妆照和首帧。", tools: [{ callId: "p1", name: "prompts_write", label: "批量写视频提示词", summary: "等你确认", isError: false, action }] as never });
    expect(replyTexts([read, card])).toEqual(["先写提示词，后面还有定妆照和首帧。"]);
    expect(toolRows([read, card]).map((r) => r.note)).toEqual(["先看一下", null]);
  });
  it("确认卡执行的那一轮改出的卡片,归到出卡的那一问,之后又说话也不挪走", () => {
    const tool = { callId: "p1", name: "prompts_write", label: "批量写视频提示词", summary: "等你确认", isError: false };
    const turns = groupTurns([msg(1, "user", { runId: "run-1" }), msg(2, "assistant", { runId: "run-1", tools: [tool] as never }), msg(3, "user", { runId: "run-2" }), msg(4, "assistant", { runId: "run-2" })]);
    const byTurn = cardsByTurn(turns, [changeset({ id: "a", runId: state().runId })], [state()]);
    expect(byTurn.get(turns[0]!.key)!.map((c) => c.id)).toEqual(["a"]);
  });
});

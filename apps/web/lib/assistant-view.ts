/**
 * 小秘书面板的纯逻辑(ADR-086、ADR-087):界面线索、把消息分成一问一答、实时事件归并、改动卡片的分组和状态、助手正文的轻量排版。
 * 不依赖 React,单元测试覆盖。
 */
import type { AssistantAsk, AssistantChange, AssistantChangeset, AssistantEvent, AssistantMessage, AssistantRun, AssistantRunStatus } from "@actiwave/api";

export const ACTIVE_STATUSES: readonly AssistantRunStatus[] = ["queued", "running", "waiting"];
export const isActive = (run: Pick<AssistantRun, "status"> | null | undefined): boolean => !!run && ACTIVE_STATUSES.includes(run.status);

const PAGES: Array<[RegExp, string]> = [
  [/^\/overview$/, "作品概览"],
  [/^$/, "作品结构"],
  [/^\/codex$/, "人物与场景"],
  [/^\/graph$/, "剧情分支"],
  [/^\/graph\/shot\/[^/]+$/, "分镜"],
  [/^\/frames$/, "首帧墙"],
  [/^\/paths$/, "路径表"],
  [/^\/translate$/, "翻译"],
  [/^\/publish$/, "发布作品"],
  [/^\/play$/, "试玩"],
];

/** 当前页面在作品里的名字(发给模型的界面线索,也显示在输入框上);不在作品页里为 null */
export function pageCue(pathname: string | null | undefined): string | null {
  const m = (pathname ?? "").replace(/\/$/, "").match(/^\/create\/projects\/([^/]+)(\/.*)?$/);
  if (!m || m[1] === "new") return null;
  const rest = m[2] ?? "";
  return PAGES.find(([re]) => re.test(rest))?.[1] ?? null;
}

/** 一问一答:用户的一句话和她之后的回答(接着跑的几轮也算进同一问) */
export interface Turn {
  key: string;
  user: AssistantMessage | null;
  replies: AssistantMessage[];
  runIds: string[];
}

export function groupTurns(messages: AssistantMessage[]): Turn[] {
  const turns: Turn[] = [];
  for (const m of [...messages].sort((a, b) => a.seq - b.seq)) {
    if (m.role === "user" || !turns.length) {
      turns.push({ key: m.id, user: m.role === "user" ? m : null, replies: m.role === "user" ? [] : [m], runIds: m.runId ? [m.runId] : [] });
      continue;
    }
    const t = turns.at(-1)!;
    t.replies.push(m);
    if (m.runId && !t.runIds.includes(m.runId)) t.runIds.push(m.runId);
  }
  return turns;
}

/** 合并库里的消息和事件流里新到的消息(按 id 去重,按序号排) */
export function mergeMessages(stored: AssistantMessage[], live: AssistantMessage[]): AssistantMessage[] {
  const byId = new Map(stored.map((m) => [m.id, m]));
  for (const m of live) if (!byId.has(m.id)) byId.set(m.id, m);
  return [...byId.values()].sort((a, b) => a.seq - b.seq);
}

/** 一次工具调用的实时状态 */
export interface LiveTool {
  name: string;
  label: string;
  done: boolean;
  isError: boolean;
  summary: string | null;
}

/** 正在跑的一轮在界面上的状态 */
export interface LiveRun {
  runId: string;
  after: number;
  status: AssistantRunStatus;
  /** 这一步还没落库的正文和思考 */
  text: string;
  thinking: string;
  step: number;
  tools: Record<string, LiveTool>;
  messages: AssistantMessage[];
  /** 这一轮暂存出来的改动(最新的整张卡片) */
  changeset: AssistantChangeset | null;
  /** 收到 end 后的最终运行记录 */
  final: AssistantRun | null;
}

export function startLive(run: AssistantRun): LiveRun {
  return { runId: run.id, after: 0, status: run.status, text: "", thinking: "", step: run.steps, tools: {}, messages: [], changeset: null, final: null };
}

/** 归并一条事件;序号不大于已收到的忽略(重连补发时去重) */
export function applyEvent(live: LiveRun, ev: AssistantEvent): LiveRun {
  if (ev.seq <= live.after) return live;
  const next: LiveRun = { ...live, after: ev.seq };
  switch (ev.type) {
    case "status":
      return { ...next, status: ev.status };
    case "step":
      return { ...next, step: ev.step, text: "", thinking: "" };
    case "text":
      return { ...next, text: live.text + ev.delta };
    case "thinking":
      return { ...next, thinking: live.thinking + ev.delta };
    case "tool_start":
      return { ...next, tools: { ...live.tools, [ev.callId]: { name: ev.name, label: ev.label, done: false, isError: false, summary: null } } };
    case "tool_end": {
      const prev = live.tools[ev.callId];
      return { ...next, tools: { ...live.tools, [ev.callId]: { name: ev.name, label: prev?.label ?? ev.name, done: true, isError: ev.isError, summary: ev.summary } } };
    }
    case "message":
      return { ...next, messages: [...live.messages, ev.message], text: ev.message.role === "assistant" ? "" : live.text, thinking: ev.message.role === "assistant" ? "" : live.thinking };
    case "changeset":
      return { ...next, changeset: ev.changeset };
    case "end":
      return { ...next, status: ev.run.status, final: ev.run, text: "", thinking: "" };
    default:
      return next;
  }
}

/** 一问里的工具调用(落库的消息为准,实时状态补上进度和摘要) */
export interface ToolRow extends LiveTool {
  callId: string;
  /** 调用前她说的话(如「我先看一下概况」),挂在这一步的第一行上,展开时显示 */
  note: string | null;
}

/** 提问不算进进度(单独出提问卡片) */
const ASK_TOOL = "ask_user";
/** 写类工具:进度那一行里算「改了几次」 */
export const EDIT_TOOL_NAMES: readonly string[] = ["shot_edit", "codex_edit", "work_edit_meta", "text_replace"];

export function toolRows(replies: AssistantMessage[], live: Record<string, LiveTool> = {}): ToolRow[] {
  return replies.flatMap((m) =>
    m.tools.filter((t) => t.name !== ASK_TOOL).map((t, i) => {
      const l = live[t.callId];
      const summary = t.summary ?? l?.summary ?? null;
      const note = i === 0 && m.text.trim() ? m.text.trim() : null;
      return { callId: t.callId, name: t.name, label: t.label, done: t.summary !== null || !!l?.done, isError: t.isError || !!l?.isError, summary, note };
    }),
  );
}

/** 一问的正文:只取没有调用工具的那几步(调用前的过渡话收进读取进度里) */
export function replyTexts(replies: AssistantMessage[]): string[] {
  return replies.filter((m) => m.tools.length === 0 && m.text.trim()).map((m) => m.text);
}

/** 读完之后收成一行:「读了 3 次:看作品概况、查找 等」;改过的加上「改了 2 次」 */
export function toolsLine(rows: ToolRow[]): string {
  const labels = [...new Set(rows.map((r) => r.label))];
  const shown = labels.slice(0, 3).join("、");
  const edits = rows.filter((r) => EDIT_TOOL_NAMES.includes(r.name)).length;
  const reads = rows.length - edits;
  const counts = [reads ? `读了 ${reads} 次` : "", edits ? `改了 ${edits} 次` : ""].filter(Boolean).join("、");
  return `${counts}:${shown}${labels.length > 3 ? " 等" : ""}`;
}

/** 一问里小秘书提的问题(最后一个);没有为 null */
export function askOf(replies: AssistantMessage[]): AssistantAsk | null {
  for (const m of [...replies].reverse()) {
    const t = [...m.tools].reverse().find((x) => x.name === ASK_TOOL && x.ask);
    if (t?.ask) return t.ask;
  }
  return null;
}

// ---------- 改动卡片 ----------

/** 库里的卡片和事件流里新到的合并(同一批按 id 换成新的,按创建先后排) */
export function mergeChangesets(stored: AssistantChangeset[], live: AssistantChangeset | null | undefined): AssistantChangeset[] {
  if (!live) return stored;
  const rest = stored.filter((c) => c.id !== live.id);
  return [...rest, live].sort((a, b) => a.createdAt.localeCompare(b.createdAt));
}

/** 每一问下面显示哪几张卡片:按最后改到它的那一轮;找不到那一轮的放在最后一问下面 */
export function cardsByTurn(turns: Turn[], changesets: AssistantChangeset[]): Map<string, AssistantChangeset[]> {
  const out = new Map<string, AssistantChangeset[]>();
  const last = turns.at(-1);
  for (const cs of changesets) {
    const turn = turns.find((t) => t.runIds.includes(cs.runId)) ?? last;
    if (!turn) continue;
    out.set(turn.key, [...(out.get(turn.key) ?? []), cs]);
  }
  return out;
}

export interface ChangeGroupView {
  key: string;
  res: AssistantChange["group"]["res"];
  id: string;
  title: string;
  items: AssistantChange[];
}

/** 卡片上的分组:同一镜、同一个条目、作品信息各成一组,按第一次出现的先后 */
export function groupChanges(items: AssistantChange[]): ChangeGroupView[] {
  const groups: ChangeGroupView[] = [];
  for (const item of items) {
    const key = `${item.group.res}:${item.group.id}`;
    const g = groups.find((x) => x.key === key);
    if (g) g.items.push(item);
    else groups.push({ key, res: item.group.res, id: item.group.id, title: item.group.title, items: [item] });
  }
  return groups;
}

export const GROUP_KIND: Record<AssistantChange["group"]["res"], string> = { shot: "分镜", codex: "设定", project: "作品", graph: "剧情图", l10n: "译文" };

/** 已应用的一组收成一行:「台词、情节描述 · 3 处」 */
export function groupSummary(items: AssistantChange[]): string {
  const fields = [...new Set(items.map((i) => i.field))];
  const shown = `${fields.slice(0, 2).join("、")}${fields.length > 2 ? " 等" : ""}`;
  return items.length > 1 ? `${shown} · ${items.length} 处` : shown;
}

export type CardTone = "pending" | "applied" | "danger" | "muted";

/** 卡片右上角的状态 */
export function cardStatus(cs: AssistantChangeset, at: (iso: string) => string): { label: string; tone: CardTone } {
  const count = (states: AssistantChange["state"][]) => cs.items.filter((i) => states.includes(i.state)).length;
  switch (cs.status) {
    case "pending": {
      const blocked = count(["conflict", "rejected"]);
      return blocked ? { label: `${blocked} 项冲突`, tone: "danger" } : { label: "待应用", tone: "pending" };
    }
    case "applied": {
      const undone = count(["undone", "kept", "missing"]);
      if (count(["undo_conflict"])) return { label: `已撤销 ${undone} 项`, tone: "muted" };
      return { label: `已应用 ${cs.appliedAt ? at(cs.appliedAt) : ""}`.trim(), tone: "applied" };
    }
    case "undone":
      return { label: "已撤销", tone: "muted" };
    default:
      return { label: "已放弃", tone: "muted" };
  }
}

/** 卡片上一项的标题:「第 1 拍 · 老周 · 台词」 */
export const changeLabel = (item: AssistantChange) => (item.where && item.where !== item.group.title ? `${item.where} · ${item.field}` : item.field);

// ---------- 正文排版:段落、列表、表格、加粗、行内代码 ----------

export type Inline = { t: "text"; v: string } | { t: "strong"; v: string } | { t: "code"; v: string };
export type Block =
  | { t: "p"; v: Inline[] }
  | { t: "h"; v: Inline[] }
  | { t: "ul"; items: Inline[][] }
  | { t: "ol"; items: Inline[][] }
  | { t: "table"; rows: Inline[][][]; head: boolean };

export function inlines(text: string): Inline[] {
  const out: Inline[] = [];
  const re = /\*\*([^*]+)\*\*|`([^`]+)`/g;
  let at = 0;
  for (let m = re.exec(text); m; m = re.exec(text)) {
    if (m.index > at) out.push({ t: "text", v: text.slice(at, m.index) });
    out.push(m[1] !== undefined ? { t: "strong", v: m[1] } : { t: "code", v: m[2]! });
    at = m.index + m[0].length;
  }
  if (at < text.length) out.push({ t: "text", v: text.slice(at) });
  return out;
}

const cells = (line: string) => line.trim().replace(/^\|/, "").replace(/\|$/, "").split("|").map((c) => inlines(c.trim()));

export function blocks(text: string): Block[] {
  const out: Block[] = [];
  const lines = text.replace(/\r\n/g, "\n").split("\n");
  let para: string[] = [];
  const flush = () => {
    if (para.length) out.push({ t: "p", v: inlines(para.join("\n")) });
    para = [];
  };
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!;
    const trimmed = line.trim();
    if (!trimmed) {
      flush();
      continue;
    }
    const heading = trimmed.match(/^#{1,6}\s+(.*)$/);
    if (heading) {
      flush();
      out.push({ t: "h", v: inlines(heading[1]!) });
      continue;
    }
    const bullet = trimmed.match(/^[-*•]\s+(.*)$/);
    const numbered = trimmed.match(/^\d+[.)、]\s*(.*)$/);
    if (bullet || numbered) {
      flush();
      const kind = bullet ? "ul" : "ol";
      const last = out.at(-1);
      const item = inlines((bullet ?? numbered)![1]!);
      if (last && last.t === kind) last.items.push(item);
      else out.push(kind === "ul" ? { t: "ul", items: [item] } : { t: "ol", items: [item] });
      continue;
    }
    if (trimmed.startsWith("|")) {
      flush();
      const rows: Inline[][][] = [];
      let head = false;
      let j = i;
      for (; j < lines.length && lines[j]!.trim().startsWith("|"); j++) {
        const row = lines[j]!.trim();
        if (/^\|?[\s:|-]+\|?$/.test(row) && row.includes("-")) {
          // 第一行下面的分隔线:第一行是表头
          if (rows.length === 1) head = true;
          continue;
        }
        rows.push(cells(row));
      }
      out.push({ t: "table", rows, head });
      i = j - 1;
      continue;
    }
    para.push(line);
  }
  flush();
  return out;
}

/** 已进行的秒数 → 「12 秒」「2 分 05 秒」 */
export function elapsed(fromIso: string | null, now = Date.now()): string {
  if (!fromIso) return "";
  const s = Math.max(0, Math.round((now - new Date(fromIso).getTime()) / 1000));
  return s < 60 ? `${s} 秒` : `${Math.floor(s / 60)} 分 ${String(s % 60).padStart(2, "0")} 秒`;
}

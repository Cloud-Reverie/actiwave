/**
 * 小秘书面板的纯逻辑(ADR-086、ADR-087、ADR-088):界面线索、把消息分成一问一答、实时事件归并、改动卡片的分组和状态、
 * 确认卡(补翻;出首帧、生成视频、配音,ADR-089;批量写提示词、定妆照、设定图,ADR-096)的状态、助手正文的轻量排版。不依赖 React,单元测试覆盖。
 */
import { proposalScope } from "@actiwave/api";
import { wikiByTitle, wikiMeta, type WikiMeta } from "@actiwave/wiki/meta";
import type {
  AssistantActionProposal,
  AssistantActionState,
  MediaItemCategory,
  MediaItem,
  MediaKind,
  MediaProposal,
  PromptsProposal,
  AssistantAsk,
  AssistantChange,
  AssistantChangeset,
  AssistantCompaction,
  AssistantEvent,
  AssistantMessage,
  AssistantRun,
  AssistantRunStatus,
} from "@actiwave/api";

export const ACTIVE_STATUSES: readonly AssistantRunStatus[] = ["queued", "running", "waiting"];
export const isActive = (run: Pick<AssistantRun, "status"> | null | undefined): boolean => !!run && ACTIVE_STATUSES.includes(run.status);

const PAGES: Array<[RegExp, string]> = [
  [/^\/overview$/, "概览"],
  [/^$/, "作品结构"],
  [/^\/codex$/, "人物与场景"],
  [/^\/graph$/, "剧情"],
  [/^\/route$/, "章节路线"],
  [/^\/graph\/shot\/[^/]+$/, "分镜"],
  [/^\/frames$/, "画面与视频"],
  [/^\/paths$/, "路径表"],
  [/^\/translate$/, "翻译"],
  [/^\/publish$/, "发布"],
  [/^\/play$/, "试玩"],
];

/** 作品之外的页面(ADR-094):创作端其他页和 Wiki */
const OUTSIDE_PAGES: Array<[RegExp, string]> = [
  [/^\/create\/(new|projects\/new)$/, "新建作品"],
  [/^\/create(\/projects)?$/, "我的作品"],
  [/^\/create\/tasks$/, "任务队列"],
  [/^\/create\/quota$/, "我的额度"],
  [/^\/create\/assets(\/.*)?$/, "资产库"],
  [/^\/create\/own-models$/, "自带模型"],
  [/^\/wiki$/, "凌波 Wiki"],
];

/** 当前页面的名字(发给模型的界面线索,也显示在输入框上);认不出的页面为 null */
export function pageCue(pathname: string | null | undefined): string | null {
  const path = (pathname ?? "").replace(/\/$/, "");
  const wiki = /^\/wiki\/([^/]+)$/.exec(path)?.[1];
  if (wiki) return wikiMeta(wiki) ? `Wiki「${wikiMeta(wiki)!.title}」` : null;
  const outside = OUTSIDE_PAGES.find(([re]) => re.test(path))?.[1];
  if (outside) return outside;
  const m = path.match(/^\/create\/projects\/([^/]+)(\/.*)?$/);
  if (!m) return null;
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

/** 哪几问里把较早的对话压成过摘要(ADR-093):压缩发生在序号为 seq 的消息之后,算在那条消息所在的一问里 */
export function compactedTurns(turns: Turn[], compactions: AssistantCompaction[]): Set<string> {
  const out = new Set<string>();
  for (const c of compactions) {
    const turn = turns.filter((t) => (t.user ?? t.replies[0])!.seq <= c.seq).at(-1);
    if (turn) out.add(turn.key);
  }
  return out;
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
  /** 需确认的工具出的确认卡(补翻) */
  action?: AssistantActionProposal | null;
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
  /** 动作轮(确认了的补翻)的进度 */
  action: AssistantActionState | null;
  /** 对话太长,正在整理(ADR-093) */
  compacting: boolean;
  /** 这一轮里把较早的对话压成摘要的地方 */
  compactions: AssistantCompaction[];
  /** 收到 end 后的最终运行记录 */
  final: AssistantRun | null;
}

export function startLive(run: AssistantRun): LiveRun {
  return { runId: run.id, after: 0, status: run.status, text: "", thinking: "", step: run.steps, tools: {}, messages: [], changeset: null, action: null, compacting: false, compactions: [], final: null };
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
      return {
        ...next,
        tools: { ...live.tools, [ev.callId]: { name: ev.name, label: prev?.label ?? ev.name, done: true, isError: ev.isError, summary: ev.summary, action: ev.action ?? null } },
      };
    }
    case "message":
      return { ...next, messages: [...live.messages, ev.message], text: ev.message.role === "assistant" ? "" : live.text, thinking: ev.message.role === "assistant" ? "" : live.thinking };
    case "changeset":
      return { ...next, changeset: ev.changeset };
    case "action":
      return { ...next, action: ev.action };
    case "compact":
      return { ...next, compacting: ev.running, compactions: ev.compaction ? [...live.compactions, ev.compaction] : live.compactions };
    case "end":
      return { ...next, status: ev.run.status, final: ev.run, text: "", thinking: "", compacting: false };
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
/** 写类工具:进度那一行里算「改了几次」(起草、记备忘也算) */
export const EDIT_TOOL_NAMES: readonly string[] = [
  "shot_edit",
  "shots_set",
  "voice_set",
  "codex_edit",
  "work_edit_meta",
  "text_replace",
  "story_edit",
  "shot_create",
  "shot_board_edit",
  "l10n_edit",
  "skill_draft",
  "memo_save",
];

/** 需确认的工具:进度那一行里算「出了几张确认卡」 */
export const CONFIRM_TOOL_NAMES: readonly string[] = ["l10n_translate", "media_generate", "codex_generate", "prompts_write"];

export function toolRows(replies: AssistantMessage[], live: Record<string, LiveTool> = {}): ToolRow[] {
  return replies.flatMap((m) =>
    m.tools.filter((t) => t.name !== ASK_TOOL).map((t, i) => {
      const l = live[t.callId];
      const summary = t.summary ?? l?.summary ?? null;
      const note = i === 0 && !endsWithCard(m) && m.text.trim() ? m.text.trim() : null;
      const action = t.action ?? l?.action ?? null;
      return { callId: t.callId, name: t.name, label: t.label, done: t.summary !== null || !!l?.done, isError: t.isError || !!l?.isError, summary, note, action };
    }),
  );
}

/** 出了确认卡的那一步:这一轮到此结束,同一步里说的话就是最后的回答 */
const endsWithCard = (m: AssistantMessage) => m.tools.some((t) => t.action && !t.isError);

/** 一问的正文:没有调用工具的那几步,和出确认卡的那一步(其余调用前的过渡话收进读取进度里) */
export function replyTexts(replies: AssistantMessage[]): string[] {
  return replies.filter((m) => (m.tools.length === 0 || endsWithCard(m)) && m.text.trim()).map((m) => m.text);
}

/** 查 Wiki 的工具(ADR-094):搜文章;记下没有答案的问题 */
export const WIKI_TOOL_NAMES: readonly string[] = ["wiki_search", "wiki_miss"];
const WIKI_NOTHING = /^没有找到/;

/** 读完之后收成一行:「读了 3 次:看作品概况、查找 等」;改过的加上「改了 2 次」;查过 Wiki 的写「查了 Wiki 和这部作品」 */
export function toolsLine(rows: ToolRow[]): string {
  const wiki = rows.filter((r) => WIKI_TOOL_NAMES.includes(r.name));
  if (wiki.length) {
    const rest = rows.filter((r) => !WIKI_TOOL_NAMES.includes(r.name));
    const edits = rest.filter((r) => EDIT_TOOL_NAMES.includes(r.name)).length;
    const found = wiki.some((r) => r.name === "wiki_search" && !r.isError && !WIKI_NOTHING.test(r.summary ?? ""));
    const looked = rest.length > edits ? "查了 Wiki 和这部作品" : "查了 Wiki";
    return [found ? looked : `${looked}，Wiki 里没有找到相关内容`, edits ? `改了 ${edits} 次` : ""].filter(Boolean).join("，");
  }
  const labels = [...new Set(rows.map((r) => r.label))];
  const shown = labels.slice(0, 3).join("、");
  const edits = rows.filter((r) => EDIT_TOOL_NAMES.includes(r.name)).length;
  // 需确认的工具(补翻、生成)出的是确认卡,不算读也不算改(出错或没什么可做、没出卡的算读了一次)
  const confirms = rows.filter((r) => CONFIRM_TOOL_NAMES.includes(r.name) && !r.isError && !!r.action).length;
  const reads = rows.length - edits - confirms;
  const counts = [reads ? `读了 ${reads} 次` : "", edits ? `改了 ${edits} 次` : "", confirms ? `出了 ${confirms} 张确认卡` : ""].filter(Boolean).join("、");
  return `${counts}:${shown}${labels.length > 3 ? " 等" : ""}`;
}

/** 回答最后单独一行「出自 Wiki：《标题》《标题》」(系统提示里约定的写法) */
const SOURCE_LINE = /\n*^[ \t>*_-]*出自\s*Wiki\s*[:：]?[ \t]*(.*)$/im;

/** 把来源那一行从正文里拿掉,换成来源卡片用的文章;认不出的标题不显示。流式显示时那一行没写完也先拿掉 */
export function splitSources(text: string): { text: string; sources: WikiMeta[] } {
  const m = SOURCE_LINE.exec(text);
  if (!m) return { text, sources: [] };
  const found = [...m[1]!.matchAll(/《([^《》]+)》/g)].map((t) => wikiByTitle(t[1]!)).filter((x): x is WikiMeta => !!x);
  return { text: `${text.slice(0, m.index)}${text.slice(m.index + m[0].length)}`.trim(), sources: [...new Set(found)] };
}

/** 一问里小秘书提的问题(最后一个);没有为 null */
export function askOf(replies: AssistantMessage[]): AssistantAsk | null {
  for (const m of [...replies].reverse()) {
    const t = [...m.tools].reverse().find((x) => x.name === ASK_TOOL && x.ask);
    if (t?.ask) return t.ask;
  }
  return null;
}

// ---------- 确认卡(补翻,ADR-088) ----------

/** 一问里出的确认卡:按出卡的工具调用 */
export interface ActionCardView {
  callId: string;
  proposal: AssistantActionProposal;
}

export function actionCardsOf(rows: ToolRow[]): ActionCardView[] {
  return rows.flatMap((r) => (r.action && !r.isError ? [{ callId: r.callId, proposal: r.action }] : []));
}

/** 卡后来怎样了:正在跑的动作轮的进度优先,其次是对话详情里的 */
export function actionStateOf(callId: string, states: AssistantActionState[], live: AssistantActionState | null | undefined): AssistantActionState | null {
  if (live && live.callId === callId) return live;
  return states.find((s) => s.callId === callId) ?? null;
}

export type ActionPhase = "awaiting" | "expired" | "declined" | "running" | "done" | "stopped" | "failed" | "interrupted";

/** 卡片现在处在哪一步:没有记录的卡,在最后一问、这一轮也结束了是「等你确认」,否则已过期 */
export function actionPhase(state: AssistantActionState | null, latest: boolean): ActionPhase {
  if (!state) return latest ? "awaiting" : "expired";
  if (state.status === "queued" || state.status === "running") return "running";
  return state.status;
}

/**
 * 一问里还算数的确认卡:同一范围(同一种动作、同一种语言或同几镜)出了两张,只有后一张能确认(和服务端的过期规则一致)。
 * 不在最后一问的卡另由调用方判过期(之后用户又说了话)。
 */
export function latestActionCalls(cards: ActionCardView[]): Set<string> {
  const last = new Map<string, string>();
  for (const c of cards) last.set(proposalScope(c.proposal), c.callId);
  return new Set(last.values());
}

/** 动作轮进行中、结束后的一句话(卡片正文用);points 把千分之一点换成「12.3 点」 */
export function actionResultText(state: AssistantActionState, langName: string, points: (mpt: number) => string): string {
  const done = state.done;
  const left = state.remaining ?? 0;
  const issues = state.issues ? `,其中 ${state.issues} 条有提醒` : "";
  const spent = state.spentMpt > 0 ? `花了 ${points(state.spentMpt)}` : "没花点数";
  switch (state.status) {
    case "queued":
    case "running":
      return state.total == null ? "正在准备…" : `已译 ${done} / ${state.total} 条${state.spentMpt > 0 ? ` · ${spent}` : ""}`;
    case "done":
      return left > 0
        ? `译了 ${done} 条${issues},还有 ${left} 条没译成(可以再让小秘书补一次)。${spent}。`
        : `${langName}译文补齐了:译了 ${done} 条${issues}。${spent}。`;
    case "stopped":
      return `已停止:译了 ${done} 条${left ? `,还剩 ${left} 条` : ""}。已译的都留着。${spent}。`;
    case "failed":
      return `出错了:${state.error ?? "翻译服务暂时用不了"}。已译的 ${done} 条留着。${spent}。`;
    case "interrupted":
      return `被服务更新打断了:已译的 ${done} 条留着${left ? `,还剩 ${left} 条` : ""}。要接着译,跟小秘书说一声。${spent}。`;
    case "declined":
      return "你没有确认,这次没有补翻。";
  }
}

// ---------- 批量写提示词的卡(ADR-096) ----------

/** 要写的拍按为什么要写合计:「12 拍还没有 · 3 拍剧本改过」 */
export function promptsWhyText(p: Pick<PromptsProposal, "beats">): string {
  const n = (why: PromptsProposal["beats"][number]["why"]) => p.beats.filter((b) => b.why === why).length;
  return [n("none") && `${n("none")} 拍还没有`, n("stale") && `${n("stale")} 拍写好后剧本又改过`, n("redo") && `${n("redo")} 拍重写`].filter(Boolean).join(" · ");
}

/** 不动的几拍写成一句;没有时为空 */
export function promptsKeptText(p: Pick<PromptsProposal, "own" | "fresh">): string {
  const parts = [p.own ? `${p.own} 拍是你自己写的` : "", p.fresh ? `${p.fresh} 拍已由 AI 写好` : ""].filter(Boolean);
  return parts.length ? `另有 ${parts.join("、")}，保持不变。` : "";
}

/** 写提示词那一轮进行中、结束后的一句话 */
export function promptsResultText(state: AssistantActionState, points: (mpt: number) => string): string {
  const done = state.done;
  const left = state.remaining ?? 0;
  const spent = state.spentMpt > 0 ? `花了 ${points(state.spentMpt)}` : "没花点数";
  const kept = done ? `写好 ${done} 拍，已放进改动卡片` : "没有写成";
  const rest = left ? `，还有 ${left} 拍没写` : "";
  const again = left ? "要接着写，跟小秘书说一声，只会写剩下的。" : "";
  switch (state.status) {
    case "queued":
    case "running":
      return state.total == null ? "正在准备…" : `已写 ${done} / ${state.total} 拍${state.spentMpt > 0 ? ` · ${spent}` : ""}`;
    case "done":
      if (!done && !left) return `这些拍已经不用写了。${spent}。`;
      return left ? `${kept}${rest}${state.error ? `（${state.error}）` : ""}。${again}${spent}。` : `${kept}，应用后写进作品。${spent}。`;
    case "stopped":
      return `已停止：${kept}${rest}。${again}${spent}。`;
    case "failed":
      return `出错了：${state.error ?? "写提示词的服务暂时用不了"}。${kept}。${spent}。`;
    case "interrupted":
      return `被服务更新打断了：${kept}${rest}。${again}${spent}。`;
    case "declined":
      return "你没有确认，这次没有写。";
  }
}

// ---------- 生成卡(出首帧、生成视频、配音,ADR-089;定妆照、设定图,ADR-096) ----------

export const MEDIA_TITLE: Record<MediaKind, string> = { frame: "出首帧", video: "生成视频", voice: "配音", anchor: "出定妆照", imageset: "出设定图" };
/** 一项的单位 */
export const MEDIA_UNIT: Record<MediaKind, string> = { frame: "拍", video: "拍", voice: "句", anchor: "个人物", imageset: "个条目" };
/** 单位当名词用:「没有需要生成的人物」 */
export const mediaNoun = (media: MediaKind) => MEDIA_UNIT[media].replace(/^个/, "");
/** 数量的单位:张图、秒视频、个字 */
export const MEDIA_AMOUNT: Record<MediaKind, string> = { frame: "张", video: "秒", voice: "字", anchor: "张", imageset: "张" };

export const MEDIA_CATEGORY: Record<MediaItemCategory, string> = {
  go: "生成",
  noImage: "没接图",
  unusable: "图用不上",
  prefer: "要选一边",
  noAnchor: "没有定妆照",
  blocked: "生成不了",
  skip: "不用出图",
  done: "不重出",
  noVoice: "配不了",
};

/**
 * 卡上逐条列的和合成一句的:已经有的、正在出的不逐条列(全片一起提时会有几十拍),按原因合计写成一句。
 * 例:「另有 12 拍已经有首帧、3 拍正在出图，不重复生成。」;没有时 rest 为空。
 */
export function mediaRows(p: Pick<MediaProposal, "media" | "items">): { rows: MediaItem[]; rest: string } {
  const why = new Map<string, number>();
  for (const i of p.items) if (i.category === "done") why.set(i.message ?? "已经有了", (why.get(i.message ?? "已经有了") ?? 0) + 1);
  const parts = [...why].map(([text, n]) => `${n} ${MEDIA_UNIT[p.media]}${text}`);
  return { rows: p.items.filter((i) => i.category !== "done"), rest: parts.length ? `另有 ${parts.join("、")}，不重复生成。` : "" };
}

/** 卡的标题里写涉及什么:一镜写标题,几镜写镜数;设定条目同理 */
export function mediaScopeText(p: Pick<MediaProposal, "media" | "shots"> & { entities?: MediaProposal["entities"] | undefined }): string {
  const names = p.entities ? p.entities.map((e) => e.name) : p.shots.map((s) => s.title);
  return names.length === 1 ? `「${names[0]!}」` : `${names.length} ${p.entities ? MEDIA_UNIT[p.media] : "镜"}`;
}

/** 生成卡受理之后的一句话(卡片正文用) */
export function mediaResultText(state: AssistantActionState, media: MediaKind, points: (mpt: number) => string): string {
  const spent = state.spentMpt > 0 ? `目前记在这次名下 ${points(state.spentMpt)}` : "没花点数";
  const unit = MEDIA_UNIT[media];
  switch (state.status) {
    case "queued":
    case "running":
      return "正在受理…";
    case "declined":
      return "你没有确认,这次没有生成。";
    case "failed":
    case "interrupted":
    case "stopped":
      if (!state.total) return `没有受理:${state.error ?? "生成服务暂时用不了"}。没有生成,也没扣点数。`;
      break;
    case "done":
      break;
  }
  const total = state.total ?? 0;
  if (total === 0) return `按你选的,这次没有要生成的${mediaNoun(media)}(都跳过了),没扣点数。`;
  const p = state.progress ?? { ready: 0, failed: 0, pending: total, written: 0, changed: 0 };
  const skipped = state.remaining ? `,跳过 ${state.remaining} ${unit}` : "";
  const head = `受理了 ${total} 个任务${skipped}`;
  const failed = p.failed ? `,失败 ${p.failed} 个` : "";
  if (p.pending > 0) return `${head}:出好 ${p.ready} 个${failed},还有 ${p.pending} 个在生成。${spent}。`;
  const tail: Record<MediaKind, string> = {
    voice: `已写回台词 ${p.written} 句${p.changed ? `,${p.changed} 句生成好时台词已经改了,没写回(音频在素材库里)` : ""}`,
    frame: "到分镜页各拍的首帧节点上挑用哪张",
    video: "没指定成片的拍会播最新生成的这段",
    anchor: "先出好的已经用上，想换到「人物与场景」点图挑",
    imageset: "先出好的已经用上，想换到「人物与场景」点图挑",
  };
  return `${head},都结束了:出好 ${p.ready} 个${failed}。${tail[media]}。${spent}。`;
}

export const ACTION_PILL: Record<ActionPhase, { label: string; tone: "info" | "pending" | "applied" | "danger" | "muted" }> = {
  awaiting: { label: "待确认", tone: "info" },
  expired: { label: "已过期", tone: "muted" },
  declined: { label: "已取消", tone: "muted" },
  running: { label: "翻译中", tone: "pending" },
  done: { label: "已完成", tone: "applied" },
  stopped: { label: "已停止", tone: "muted" },
  failed: { label: "出错", tone: "danger" },
  interrupted: { label: "已中断", tone: "danger" },
};

// ---------- 创作备忘(ADR-088) ----------

/** 和服务端的 AssistantMemoSchema 一致:一行一条,至多 20 条、每条至多 100 字 */
export const MEMO_MAX_LINES = 20;
export const MEMO_LINE_MAX = 100;

export const memoLines = (memo: string): string[] =>
  memo
    .split("\n")
    .map((l) => l.trim())
    .filter(Boolean);

/** 用户改的备忘有什么不合规的;没有返回 null */
export function memoProblem(text: string): string | null {
  const lines = memoLines(text);
  if (lines.length > MEMO_MAX_LINES) return `最多 ${MEMO_MAX_LINES} 条,现在有 ${lines.length} 条`;
  const long = lines.findIndex((l) => [...l].length > MEMO_LINE_MAX);
  if (long >= 0) return `第 ${long + 1} 条超过了 ${MEMO_LINE_MAX} 字`;
  return null;
}

// ---------- 改动卡片 ----------

/** 库里的卡片和事件流里新到的合并(同一批按 id 换成新的,按创建先后排) */
export function mergeChangesets(stored: AssistantChangeset[], live: AssistantChangeset | null | undefined): AssistantChangeset[] {
  if (!live) return stored;
  const rest = stored.filter((c) => c.id !== live.id);
  return [...rest, live].sort((a, b) => a.createdAt.localeCompare(b.createdAt));
}

/**
 * 每一问下面显示哪几张卡片:按最后改到它的那一轮;确认卡执行的那一轮没有自己的消息(批量写提示词,ADR-096),
 * 归到出那张确认卡的一问;都找不到的放在最后一问下面
 */
export function cardsByTurn(turns: Turn[], changesets: AssistantChangeset[], actions: AssistantActionState[] = []): Map<string, AssistantChangeset[]> {
  const out = new Map<string, AssistantChangeset[]>();
  const last = turns.at(-1);
  for (const cs of changesets) {
    const callId = actions.find((a) => a.runId === cs.runId)?.callId;
    const turn = turns.find((t) => t.runIds.includes(cs.runId) || (callId && t.replies.some((m) => m.tools.some((x) => x.callId === callId)))) ?? last;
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

export const GROUP_KIND: Record<AssistantChange["group"]["res"], string> = { shot: "分镜", codex: "设定", project: "作品", graph: "剧情图", route: "剧情", l10n: "译文" };

/** 已应用的一组收成一行:「台词、情节描述 · 3 处」 */
export function groupSummary(items: AssistantChange[]): string {
  const fields = [...new Set(items.map((i) => i.field))];
  const shown = `${fields.slice(0, 2).join("、")}${fields.length > 2 ? " 等" : ""}`;
  return items.length > 1 ? `${shown} · ${items.length} 处` : shown;
}

/** 设置类的项(ADR-095):值都很短,卡片上写成一行「6 秒 → 5 秒」,不分「原」「改」两行 */
const SETTING_FIELDS: ReadonlySet<string> = new Set(["时长", "镜位", "运镜", "过渡", "配乐", "配音音色", "旁白音色"]);

/** 卡片上一组里的一行:普通的一项,或者合起来的几项设置(同一处改法一样的几拍) */
export type ChangeLineView =
  | { kind: "item"; key: string; item: AssistantChange }
  | { kind: "setting"; key: string; label: string; before: string; after: string; voice: string | null; notes: string[] };

/** 「第 1 拍」「第 2 拍」… → 「第 1–3、5 拍」 */
function beatsText(numbers: number[]): string {
  const sorted = [...new Set(numbers)].sort((a, b) => a - b);
  const parts: string[] = [];
  for (let i = 0; i < sorted.length; i++) {
    const from = sorted[i]!;
    while (sorted[i + 1] === sorted[i]! + 1) i++;
    const to = sorted[i]!;
    parts.push(from === to ? String(from) : to === from + 1 ? `${from}、${to}` : `${from}–${to}`);
  }
  return `第 ${parts.join("、")} 拍`;
}

/**
 * 一组改动排成几行:设置类的项写成一行,同一镜里改法一样的几拍合成一行(「第 1–4 拍 · 时长 6 秒 → 5 秒」);
 * 其余的项照旧。只是显示时合并,应用、冲突、撤销仍按一项一项算。
 */
export function changeLines(items: AssistantChange[]): ChangeLineView[] {
  const out: ChangeLineView[] = [];
  const merged = new Map<string, { line: Extract<ChangeLineView, { kind: "setting" }>; beats: number[] }>();
  for (const item of items) {
    if (item.kind !== "set" || !SETTING_FIELDS.has(item.field)) {
      out.push({ kind: "item", key: item.id, item });
      continue;
    }
    const beat = Number(/^第 (\d+) 拍$/.exec(item.where)?.[1] ?? 0);
    const key = beat ? JSON.stringify([item.field, item.before, item.after]) : item.id;
    const hit = merged.get(key);
    if (hit) {
      hit.beats.push(beat);
      hit.line.label = `${beatsText(hit.beats)} · ${item.field}`;
      hit.line.notes = [...new Set([...hit.line.notes, ...item.notes])];
      continue;
    }
    // 只有「这一镜」「旁白」这类位置的,行首不重复写
    const label = beat || item.field === "旁白音色" || item.where === "这一镜" ? (beat ? changeLabel(item) : item.field) : changeLabel(item);
    const line: Extract<ChangeLineView, { kind: "setting" }> = {
      kind: "setting", key: item.id, label, before: item.before ?? "未设置", after: item.after ?? "不设置", voice: item.voice ?? null, notes: item.notes,
    };
    merged.set(key, { line, beats: [beat] });
    out.push(line);
  }
  return out;
}

/** 收起来的一大批改动,最上面一句话说清改了什么:「时长改成 7 秒（46 处）、过渡改成硬切（46 处）」 */
export function batchSummary(items: AssistantChange[]): string {
  const fields = new Map<string, AssistantChange[]>();
  for (const i of items) fields.set(i.field, [...(fields.get(i.field) ?? []), i]);
  const parts = [...fields].map(([field, list]) => {
    const same = SETTING_FIELDS.has(field) && list.every((i) => i.kind === "set" && i.after === list[0]!.after);
    return `${field}${same ? (list[0]!.after === null ? "清掉" : `改成${/^[\da-z]/i.test(list[0]!.after) ? " " : ""}${list[0]!.after}`) : ""}（${list.length} 处）`;
  });
  return `${parts.slice(0, 4).join("、")}${parts.length > 4 ? " 等" : ""}`;
}

/** 一批改动超过这么多项,或者写出来超过这么多字(比如全片的视频提示词)时,卡片上各组先收起来,只留每组一行的小结 */
const CARD_FOLD_ITEMS = 30;
const CARD_FOLD_CHARS = 4000;
export function foldsAtFirst(groups: ReadonlyArray<{ items: AssistantChange[] }>): boolean {
  if (groups.length < 2) return false;
  const items = groups.flatMap((g) => g.items);
  return items.length > CARD_FOLD_ITEMS || items.reduce((n, i) => n + (i.before?.length ?? 0) + (i.after?.length ?? 0), 0) > CARD_FOLD_CHARS;
}

export type CardTone = "pending" | "applied" | "danger" | "muted";

/** 卡片右上角的状态 */
export function cardStatus(cs: AssistantChangeset, at: (iso: string) => string): { label: string; tone: CardTone } {
  const count = (states: AssistantChange["state"][]) => cs.items.filter((i) => states.includes(i.state)).length;
  switch (cs.status) {
    case "pending": {
      const blocked = count(["conflict", "rejected"]);
      return blocked ? { label: `${blocked} 项冲突`, tone: "danger" } : { label: "待确认", tone: "pending" };
    }
    case "applied": {
      const undone = count(["undone", "kept", "missing"]);
      if (count(["undo_conflict"])) return { label: `已撤销 ${undone} 项`, tone: "muted" };
      return { label: `${cs.auto ? "已直接应用" : "已应用"} ${cs.appliedAt ? at(cs.appliedAt) : ""}`.trim(), tone: "applied" };
    }
    case "undone":
      return { label: "已撤销", tone: "muted" };
    default:
      return { label: "未应用", tone: "muted" };
  }
}

/**
 * 删除类的项(ADR-088,卡片里单独标出):删掉设定条目、新建的分镜、剧情线上的节点(kind remove),
 * 以及作品里的章节、变量和剧情线上的连线。分镜里删一句台词、一拍、一个选项算普通修改,照常用「删」标。
 */
export const isRemovalItem = (item: AssistantChange): boolean =>
  item.kind === "remove" || (item.kind === "delete" && (item.group.res === "project" || item.group.res === "graph"));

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

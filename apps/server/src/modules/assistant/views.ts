/**
 * 表行 → 接口形状(ADR-086)。消息按 Pi 的消息 JSON 原样存库;给界面时用户消息只显示自己说的话(text 列),
 * 助手消息带正文和这一步调用的工具,工具结果按 toolCallId 合进对应的工具调用;ask_user 的调用带上问题和选项(提问卡片)。
 */
import type { AssistantAuditMessage, AssistantMessage, AssistantRun, AssistantThread, AssistantToolCall, AssistantUsage } from "@actiwave/api";
import {
  askUserSpec, AskUserInput, assetListSpec, BATCH_TOOLS, BOARD_TOOLS, EDIT_TOOLS, L10N_EDIT_TOOLS, L10N_READ_TOOLS, l10nTranslateSpec, mediaGenerateSpec, memoSaveSpec, proposalOf, readActionRecord, READ_TOOLS, ROUTE_TOOLS, skillDraftSpec, STRUCTURE_TOOLS, VOICE_EDIT_TOOLS, VOICE_READ_TOOLS, voiceOfRun, wikiMissSpec, wikiSearchSpec,
  type ActionProposal,
} from "@actiwave/assistant";
import type { CAssistantMessageRow, CAssistantRunRow, CAssistantThreadRow } from "@actiwave/db";

const iso = (d: Date | null | undefined) => (d ? d.toISOString() : null);

const LABELS = new Map<string, string>([...READ_TOOLS, ...VOICE_READ_TOOLS, ...L10N_READ_TOOLS, ...EDIT_TOOLS, ...BATCH_TOOLS, ...VOICE_EDIT_TOOLS, ...STRUCTURE_TOOLS, ...ROUTE_TOOLS, ...L10N_EDIT_TOOLS].map((t) => [t.spec.name, t.spec.label] as const));
LABELS.set(askUserSpec.name, askUserSpec.label);
LABELS.set(l10nTranslateSpec.name, l10nTranslateSpec.label);
LABELS.set(mediaGenerateSpec.name, mediaGenerateSpec.label);
LABELS.set(skillDraftSpec.name, skillDraftSpec.label);
LABELS.set(memoSaveSpec.name, memoSaveSpec.label);
LABELS.set(assetListSpec.name, assetListSpec.label);
LABELS.set(wikiSearchSpec.name, wikiSearchSpec.label);
LABELS.set(wikiMissSpec.name, wikiMissSpec.label);
for (const t of BOARD_TOOLS) LABELS.set(t.spec.name, t.spec.label);
/** 工具给人看的名字;不认识的(以后删掉的工具)用原名 */
export const toolLabel = (name: string) => LABELS.get(name) ?? name;

export function usageOf(raw: unknown): AssistantUsage {
  const u = (raw ?? {}) as Partial<Record<keyof AssistantUsage, unknown>>;
  const n = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? Math.round(v) : 0);
  return { input: n(u.input), output: n(u.output), cacheRead: n(u.cacheRead), cacheWrite: n(u.cacheWrite) };
}

export function runView(r: CAssistantRunRow): AssistantRun {
  const action = readActionRecord(r.action);
  const voice = voiceOfRun(r).source;
  return {
    action: action ? { kind: action.kind, callId: action.callId, lang: action.lang ?? null, media: action.media ?? null } : null,
    id: r.id, threadId: r.threadId, status: r.status, stopReason: r.stopReason, error: r.error, steps: r.steps, modelKey: r.modelKey,
    persona: r.persona, personaName: voice.kind === "custom" ? voice.spec.name : voice.persona.name, chatMpt: Number(r.chatMpt), creationMpt: Number(r.creationMpt), costMilli: Number(r.costMilli),
    usage: usageOf(r.usage), createdAt: r.createdAt.toISOString(), startedAt: iso(r.startedAt), finishedAt: iso(r.finishedAt),
  };
}

export function threadView(t: CAssistantThreadRow): AssistantThread {
  return { id: t.id, projectId: t.projectId, title: t.title, status: t.status, modelRoute: t.modelRoute ?? null, lastRunAt: iso(t.lastRunAt), createdAt: t.createdAt.toISOString(), updatedAt: t.updatedAt.toISOString() };
}

interface PiBlock { type?: string; text?: string; id?: string; name?: string; arguments?: unknown }
interface PiAssistant { content?: PiBlock[]; stopReason?: string }
interface PiToolResult { toolCallId?: string; toolName?: string; isError?: boolean; details?: unknown }

/** 助手消息的正文:各段文字连起来(思考不显示) */
export function assistantText(content: unknown): string {
  const blocks = (content as PiAssistant).content ?? [];
  return blocks.filter((b) => b.type === "text" && b.text).map((b) => b.text!).join("");
}

/** 工具结果给界面的部分:摘要、是否出错、确认卡 */
interface ResultView { summary: string; isError: boolean; action: ActionProposal | null }

/** 一条助手消息(还没有工具结果时,工具的摘要为 null) */
export function assistantView(row: CAssistantMessageRow, results: Map<string, ResultView> = new Map()): AssistantMessage {
  const msg = row.content as PiAssistant;
  const tools: AssistantToolCall[] = (msg.content ?? [])
    .filter((b) => b.type === "toolCall" && b.id && b.name)
    .map((b) => {
      const r = results.get(b.id!);
      const ask = b.name === askUserSpec.name ? AskUserInput.safeParse(b.arguments) : null;
      return {
        callId: b.id!, name: b.name!, label: toolLabel(b.name!), summary: r?.summary ?? null, isError: r?.isError ?? false,
        ...(ask?.success ? { ask: { question: ask.data.question, options: ask.data.options } } : {}),
        ...(r?.action ? { action: r.action } : {}),
      };
    });
  return {
    id: row.id, seq: row.seq, runId: row.runId, role: "assistant", text: row.text ?? assistantText(row.content), tools,
    failed: msg.stopReason === "error" || msg.stopReason === "aborted", createdAt: row.createdAt.toISOString(),
  };
}

export function userView(row: CAssistantMessageRow): AssistantMessage {
  return { id: row.id, seq: row.seq, runId: row.runId, role: "user", text: row.text ?? "", tools: [], failed: false, createdAt: row.createdAt.toISOString() };
}

/** 一个对话的消息给界面:用户和助手各成条,工具结果合进工具调用 */
export function displayMessages(rows: CAssistantMessageRow[]): AssistantMessage[] {
  const results = new Map<string, ResultView>();
  for (const r of rows) {
    if (r.role !== "toolResult") continue;
    const m = r.content as PiToolResult;
    if (m.toolCallId) results.set(m.toolCallId, { summary: r.text ?? "", isError: m.isError === true, action: m.isError ? null : proposalOf(m.details) });
  }
  return rows.flatMap((r) => (r.role === "user" ? [userView(r)] : r.role === "assistant" ? [assistantView(r, results)] : []));
}

const clip = (s: string, n = 4000) => (s.length > n ? `${s.slice(0, n)}…(共 ${s.length} 字)` : s);

/** 后台审计(ADR-090):一轮的消息,工具调用多带参数和给模型的结果原文(都截到 4000 字) */
export function auditMessages(rows: CAssistantMessageRow[]): AssistantAuditMessage[] {
  const args = new Map<string, string>();
  const results = new Map<string, string>();
  for (const r of rows) {
    if (r.role === "assistant") {
      for (const b of (r.content as PiAssistant).content ?? []) if (b.type === "toolCall" && b.id) args.set(b.id, clip(JSON.stringify(b.arguments ?? {})));
    } else if (r.role === "toolResult") {
      const m = r.content as PiToolResult & { content?: PiBlock[] };
      if (m.toolCallId) results.set(m.toolCallId, clip((m.content ?? []).filter((b) => b.type === "text").map((b) => b.text ?? "").join("")));
    }
  }
  return displayMessages(rows).map((m) => ({ ...m, tools: m.tools.map((t) => ({ ...t, args: args.get(t.callId) ?? "{}", result: results.get(t.callId) ?? null })) }));
}

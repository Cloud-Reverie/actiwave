/**
 * 接入我的 Codex(ADR-092):交给创作者电脑的任务(c_codex_link_jobs)的公共件,server 和 agent 共用。
 * 排任务、让任务过期都走数据库和 pg NOTIFY,不依赖哪个进程:文字技能和小秘书在 server 里等结果,出图在 agent 里查结果。
 */
import { and, eq, inArray, isNull, sql } from 'drizzle-orm';
import { uuidv7 } from 'uuidv7';
import type { ActiwaveDb } from './client';
import type { JobTransaction } from './jobs';
import { cAiChannels, cCodexLinkDevices, cCodexLinkJobs, type AiChannelOptions, type CodexLinkJobKind } from './schema';

/** 有新任务排队:载荷是用户 id,连接器的长轮询按它醒 */
export const CODEX_JOBS_CHANNEL = 'codex_link_jobs';
/** 任务结束(完成、失败、取消、超时):载荷是任务 id,等结果的一方按它醒 */
export const CODEX_DONE_CHANNEL = 'codex_link_done';
/** 创作者本机的两个模型(0056 种子) */
export const LOCAL_TEXT_MODEL = 'codex-local-text';
export const LOCAL_IMAGE_MODEL = 'codex-local-image';
/** 最近这么久内有心跳算在线 */
export const CODEX_ONLINE_MS = 90_000;
/** 出图任务在电脑在线时最多排多久(电脑一次画一张,一批几十张要排一阵;电脑掉线后排着的由定时清理按离线结束) */
export const IMAGE_QUEUE_SEC = 2 * 60 * 60;

export const CODEX_DEFAULT_OPTIONS: Required<AiChannelOptions> = { textTimeoutSec: 300, imageTimeoutSec: 600, textLanes: 2, imageLanes: 1, offlineWaitSec: 30 };

type Conn = ActiwaveDb | JobTransaction;

/** 「创作者本机」渠道的设置(后台渠道页可调) */
export async function codexLinkOptions(conn: Pick<Conn, 'select'>): Promise<Required<AiChannelOptions>> {
  const [row] = await conn.select({ options: cAiChannels.options }).from(cAiChannels).where(eq(cAiChannels.protocol, 'creator-local')).limit(1);
  return { ...CODEX_DEFAULT_OPTIONS, ...(row?.options ?? {}) };
}

/** 这位用户现在连着、并且在线的电脑 */
export async function codexOnlineDevice(conn: Pick<Conn, 'select'>, userId: string) {
  const [row] = await conn.select().from(cCodexLinkDevices).where(and(eq(cCodexLinkDevices.userId, userId), isNull(cCodexLinkDevices.revokedAt)));
  return row && Date.now() - row.lastSeenAt.getTime() < CODEX_ONLINE_MS ? row : null;
}

export interface CodexJobInput {
  /** 指定任务 id(出图用执行记录的 id:同一次调用重复排任务只排一次) */
  id?: string;
  userId: string;
  kind: CodexLinkJobKind;
  skill: string;
  projectId?: string | null;
  model?: string | null;
  effort?: string | null;
  payload: unknown;
}

/**
 * 排一个任务并叫醒这位用户的连接器。期限:电脑不在线时只等一小会儿(连接器可能正在重连);
 * 在线时文字按文字的时限,出图按排队上限(领走时再按出图时限重算,见 server 的 claim)。返回任务 id。
 */
export async function enqueueCodexJob(conn: Conn, input: CodexJobInput): Promise<string> {
  const o = await codexLinkOptions(conn);
  const online = await codexOnlineDevice(conn, input.userId);
  const windowSec = input.kind === 'image' ? IMAGE_QUEUE_SEC : o.textTimeoutSec;
  const deadlineAt = new Date(Date.now() + (online ? windowSec : Math.min(windowSec, o.offlineWaitSec)) * 1000);
  const id = input.id ?? uuidv7();
  await conn.insert(cCodexLinkJobs).values({
    id, userId: input.userId, kind: input.kind, skill: input.skill, projectId: input.projectId ?? null,
    model: input.model ?? null, effort: input.effort ?? null, payload: input.payload, deadlineAt,
  }).onConflictDoNothing({ target: cCodexLinkJobs.id });
  await conn.execute(sql`select pg_notify(${CODEX_JOBS_CHANNEL}, ${input.userId})`);
  return id;
}

/** 过了期限还没结束的任务算过期:排着没被领走的是电脑没连上,领走了的是 Codex 没按时做完 */
export async function expireCodexJobs(conn: Conn, ids: string[]): Promise<string[]> {
  if (!ids.length) return [];
  const rows = await conn.update(cCodexLinkJobs).set({ status: 'expired', errorCode: 'timeout', finishedAt: new Date(), leaseUntil: null,
    error: sql`case when ${cCodexLinkJobs.status} = 'queued' then '电脑没有连上，任务没有送出去' else 'Codex 没有在规定时间内完成' end` })
    .where(and(inArray(cCodexLinkJobs.id, ids), inArray(cCodexLinkJobs.status, ['queued', 'running']))).returning({ id: cCodexLinkJobs.id });
  for (const r of rows) await conn.execute(sql`select pg_notify(${CODEX_DONE_CHANNEL}, ${r.id})`);
  return rows.map((r) => r.id);
}

/** 本机调用失败的类别(和连接器交回的 code 一致),disabled = 平台这边用不了 */
export type CodexFailureCode = 'offline' | 'timeout' | 'quota' | 'codex' | 'rejected' | 'cancelled' | 'unsupported' | 'disabled' | 'lost';

const REASON_TEXT: Record<CodexFailureCode, string> = {
  offline: '你的电脑没有连上，任务没有送出去。请确认电脑开着、没有睡眠，连接器在运行。',
  timeout: 'Codex 没有在规定时间内完成。',
  quota: '你的 ChatGPT 额度用完了。',
  codex: 'Codex 出错了。',
  rejected: '结果没有通过检查。',
  cancelled: '已取消。',
  unsupported: '这台电脑上的 Codex 做不了这件事。',
  disabled: '「我的 Codex」现在用不了。',
  lost: '你的电脑在任务进行中断开了，任务已结束。',
};

/** 给创作者看的失败说明:「我的 Codex：」+ 类别的说明;用不了的原因是平台写的整句话,其余是 Codex 或连接器的原话,放在括号里 */
export function codexFailureMessage(reason: CodexFailureCode, detail?: string | null): string {
  const said = detail?.trim().slice(0, 300) ?? '';
  const extra = !said ? '' : reason === 'disabled' ? `${said.replace(/[。.]$/, '')}。` : `（${said}）`;
  return `我的 Codex：${REASON_TEXT[reason]}${extra}`;
}

/**
 * 结束了但没做成的任务属于哪一类:排队时电脑一直没来领算离线,领走以后电脑断了算中途断开(lost);
 * 这两类的说明是平台写的,不带原话。
 */
export function codexJobFailure(job: { status: string; errorCode: string | null; claimedAt: Date | null; error: string | null }): { code: CodexFailureCode; detail: string | null } {
  if (job.status === 'expired' && !job.claimedAt) return { code: 'offline', detail: null };
  const code = (job.errorCode ?? (job.status === 'expired' ? 'timeout' : 'codex')) as CodexFailureCode;
  if (code === 'offline') return { code: job.claimedAt ? 'lost' : 'offline', detail: null };
  return { code: code in REASON_TEXT && code !== 'disabled' && code !== 'lost' ? code : 'codex', detail: job.error };
}

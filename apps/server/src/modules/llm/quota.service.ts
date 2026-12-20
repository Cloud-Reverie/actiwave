/** 预占/结算统一门面。HTTP 映射留接线层,金额逻辑由 server/agent 共用 @actiwave/db/budget。 */
import { HttpException, Injectable } from '@nestjs/common';
import { createHash } from 'node:crypto';
import { and, eq, sql } from 'drizzle-orm';
import { cAiLedger, cGenerationExecutions, type CAiLedgerRow, type GenerationContext } from '@actiwave/db';
import { BudgetError, CREATOR_LOCAL_PROTOCOL, chatCost, markReservation, quote, recordFuseTrip, reserve, reserveGeneration, settle, type CallOrigin, type ChatUsage, type GenerationKind } from '@actiwave/db/budget';
import type { GenerationExecution, JobTransaction } from '@actiwave/db/jobs';
import { isNotAccepted, recordChannelFailure, recordChannelSuccess } from '@actiwave/db/ai';
import { contentBytes, type ChatRequest, type ChatResult, type LLMProvider, type TokenUsage } from '@actiwave/llm';
import { db } from '../../infra/db/client';
import { log } from '../../common/log';
import { localRunOf, type LocalRun } from '../codex-link/local-text';
export { windowStart } from '@actiwave/db/budget';
/** 一次文本调用要用的模型:适配器实例、渠道 id、模型标识和冻结的上下文(ADR-082) */
export interface MeteredRoute { provider: LLMProvider; channelId: string; modelKey: string; context: GenerationContext }
/** 谁发起、算在哪个作品、哪个技能;来源默认手动(小秘书发起的带上它这一轮的 id);poolTypeId 是创作者选的额度池 */
export interface CallOwner { userId?: string; projectId?: string; skill: string; origin?: CallOrigin; originRef?: string; poolTypeId?: string | null }
/** 计费只要模型身份和冻结的上下文,不要适配器(小秘书的调用走 Pi,不经 LLMProvider) */
export type CallRoute = Pick<MeteredRoute, 'channelId' | 'modelKey' | 'context'>;
/** 受理时的预估输入:消息体积(字节)、输出上限、提示词指纹 */
export interface CallInput { inputBytes: number; maxTokens: number; promptSha256?: string }

/**
 * 一次已预占、已认领的文本调用(小秘书内核的每次模型调用,ADR-086)。调用方三选一收尾:
 * 渠道答完 settle(没回报用量转待核对)、渠道确定没收下 release、结果不明 uncertain。
 */
export interface MeteredCall {
  id: string;
  /** 按实际用量结算;返回账本行(没回报用量、转了待核对时为 null)。local = 在创作者电脑上跑的那台电脑和实际模型(ADR-092) */
  settle(usage: ChatUsage | undefined, local?: LocalRun): Promise<CAiLedgerRow | null>;
  /** 渠道确定没收下请求:没发生费用,释放预占,记一次渠道失败 */
  release(error: unknown): Promise<void>;
  /** 中断、出错、结算没确认:保留预占等待核对 */
  uncertain(): Promise<void>;
}

/**
 * 受理拒绝转成 HTTP 错误:点数不够(403,带 code = credits 和差多少点)、保险丝烧断(503,code = fuse)、其余照原状态码。
 * 保险丝强制拦下的记一次触发(受理事务已回滚,单独写)。prefix 加在提示前面(「整批未受理:」)。
 */
export function budgetHttpError(e: BudgetError, prefix = ''): HttpException {
  if (e.code === 'fuse') void recordFuseTrip(db, e).catch((err) => log.warn(`保险丝触发记录失败: ${String(err)}`));
  const message = `${prefix}${e.message}`;
  if (e.code === 'credits') return new HttpException({ message, code: 'credits', shortMpt: e.detail.shortMpt ?? null }, e.status);
  return new HttpException(e.code ? { message, code: e.code } : message, e.status);
}

@Injectable()
export class QuotaService {
  async reserveGeneration(tx: JobTransaction, run: GenerationExecution, kind: GenerationKind) {
    try { return await reserveGeneration(tx, run, kind); } catch (e) { this.rethrow(e); }
  }
  private rethrow(e: unknown): never { if (e instanceof BudgetError) throw budgetHttpError(e); throw e; }
  /** SSE 可先预占再写响应头;structured 则由包装器按最终补充后的请求预占。 */
  async beginChat(route: MeteredRoute, req: ChatRequest, owner: CallOwner) {
    req.signal?.throwIfAborted();
    const inputBytes = req.messages.reduce((n, m) => n + contentBytes(m.content) + 256, 0);
    return this.beginCall(route, { inputBytes, maxTokens: req.maxTokens as number,
      promptSha256: createHash('sha256').update(JSON.stringify(req.messages)).digest('hex') }, owner);
  }
  /** 受理一次文本调用:写调用记录、按预估预占(保险丝、额度池);拒绝转成 HTTP 错误 */
  private async beginCall(route: CallRoute, input: CallInput, owner: CallOwner): Promise<string> {
    try {
      return await db.transaction(async tx => {
        const [op] = await tx.insert(cGenerationExecutions).values({ projectId: owner.projectId ?? '', status: 'running', channelId: route.channelId, modelKey: route.modelKey,
          context: route.context, input: { skill: owner.skill, inputBytes: input.inputBytes, maxTokens: input.maxTokens,
            ...(input.promptSha256 ? { promptSha256: input.promptSha256 } : {}) },
          leaseExpiresAt: new Date(Date.now() + 180_000), nextDispatchAt: new Date(Date.now() + 180_000) }).returning();
        const q = quote(route.context, 'chat', { inputBytes: input.inputBytes, maxTokens: input.maxTokens });
        await reserve(tx, { callId: op!.id, payerId: owner.userId, projectId: owner.projectId, skill: owner.skill, kind: 'chat',
          origin: owner.origin, originRef: owner.originRef, quote: q.milli, listMpt: q.listMpt, context: route.context, poolTypeId: owner.poolTypeId });
        return op!.id;
      });
    } catch (e) { this.rethrow(e); }
  }

  /**
   * 小秘书内核的一次模型调用(ADR-086):预占、认领(调用中,租约心跳),返回收尾句柄。
   * 和 meteredProvider 用同一套预占、结算、释放、待核对与渠道健康记录。
   */
  async openCall(route: CallRoute, owner: CallOwner, input: CallInput, signal?: AbortSignal): Promise<MeteredCall> {
    signal?.throwIfAborted();
    const id = await this.beginCall(route, input, owner);
    const stop = await this.claim(id, signal);
    let closed = false;
    const once = async <T>(fn: () => Promise<T>): Promise<T> => {
      if (closed) throw new Error('这次调用已经收尾');
      closed = true;
      try { return await fn(); } finally { stop(); }
    };
    // 在创作者电脑上跑的调用(我的 Codex)不计入渠道健康
    const local = route.context.protocol === CREATOR_LOCAL_PROTOCOL;
    return {
      id,
      settle: (usage, run) => once(async () => {
        if (!local) this.healthy(route.channelId);
        try { return await this.settleCall(route.context, id, usage, run); }
        catch (e) { await this.uncertainCall(id); throw e; }
      }),
      release: (error) => once(async () => { if (!local) this.faulty(route.channelId, error); await this.releaseCall(id, error); }),
      uncertain: () => once(() => this.uncertainCall(id)),
    };
  }

  /** 认领调用(running → calling,租约内),开始心跳;返回停止心跳的函数。已取消的释放预占 */
  private async claim(id: string, signal?: AbortSignal): Promise<() => void> {
    if (signal?.aborted) {
      await db.transaction(async tx => { await markReservation(tx, id, 'released', '取消发生在渠道调用前'); await tx.update(cGenerationExecutions).set({ status: 'failed', leaseExpiresAt: null }).where(eq(cGenerationExecutions.id, id)); });
      signal.throwIfAborted();
    }
    const claimed = await db.update(cGenerationExecutions).set({ status: 'calling' }).where(and(eq(cGenerationExecutions.id, id), eq(cGenerationExecutions.status, 'running'), sql`${cGenerationExecutions.leaseExpiresAt} > now()`)).returning({ id: cGenerationExecutions.id });
    if (!claimed.length) throw new HttpException('调用预占已过期,请重新发起', 409);
    const timer = setInterval(() => { void db.update(cGenerationExecutions).set({ leaseExpiresAt: new Date(Date.now() + 180_000), heartbeatAt: new Date() })
      .where(and(eq(cGenerationExecutions.id, id), eq(cGenerationExecutions.status, 'calling'))).catch(() => {}); }, 10_000);
    return () => clearInterval(timer);
  }
  /** 按用量结算;渠道没回报用量(又不是免费模型)转待核对。local = 在创作者电脑上跑的那台电脑和实际模型(ADR-092) */
  private async settleCall(context: GenerationContext, id: string, usage?: ChatUsage, local?: LocalRun): Promise<CAiLedgerRow | null> {
    const cost = chatCost(context, usage);
    return db.transaction(async tx => {
      await tx.select().from(cGenerationExecutions).where(eq(cGenerationExecutions.id, id)).for('update');
      let row: CAiLedgerRow | null = null;
      if (cost === null) await markReservation(tx, id, 'needs_reconciliation', '渠道已返回但缺少 token 用量,费用待核对');
      else row = await settle(tx, id, cost.milli, local ? { ...cost, usage: { ...cost.usage, local } } : cost);
      if (row && local?.model) row = (await tx.update(cAiLedger).set({ upstream: local.model }).where(eq(cAiLedger.callId, id)).returning())[0] ?? row;
      await tx.update(cGenerationExecutions).set({ status: cost === null ? 'needs_reconciliation' : 'succeeded', leaseExpiresAt: null, updatedAt: new Date() }).where(eq(cGenerationExecutions.id, id));
      return row;
    });
  }
  private uncertainCall(id: string) {
    return db.transaction(async tx => {
      await tx.select().from(cGenerationExecutions).where(eq(cGenerationExecutions.id, id)).for('update');
      await markReservation(tx, id, 'needs_reconciliation', '调用中断或响应/结算未确认,保留预占等待核对');
      await tx.update(cGenerationExecutions).set({ status: 'needs_reconciliation', leaseExpiresAt: null, updatedAt: new Date() })
        .where(eq(cGenerationExecutions.id, id));
    });
  }
  // 渠道确定没收下请求(连不上、429、5xx,ADR-083):没发生费用,释放预占(技能接着换下一个模型),不进待核对
  private releaseCall(id: string, e: unknown) {
    return db.transaction(async tx => {
      await tx.select().from(cGenerationExecutions).where(eq(cGenerationExecutions.id, id)).for('update');
      await markReservation(tx, id, 'released', `渠道没收下请求:${(e instanceof Error ? e.message : String(e)).slice(0, 200)}`);
      await tx.update(cGenerationExecutions).set({ status: 'failed', error: e instanceof Error ? e.message.slice(0, 500) : String(e), leaseExpiresAt: null, updatedAt: new Date() })
        .where(eq(cGenerationExecutions.id, id));
    });
  }
  // 渠道健康(ADR-082):渠道答上来记一次成功,连不上、429、5xx 记一次失败;记不上不影响这次调用
  private healthy(channelId: string) { void recordChannelSuccess(db, channelId).catch(e => log.warn(`渠道健康记录失败: ${String(e)}`)); }
  private faulty(channelId: string, e: unknown) { void recordChannelFailure(db, channelId, e).catch(err => log.warn(`渠道健康记录失败: ${String(err)}`)); }
  meteredProvider(route: MeteredRoute, owner: CallOwner, prepared?: string): LLMProvider {
    const service = this, raw = route.provider;
    let usedPrepared = false;
    const begin = async (req: ChatRequest) => {
      if (prepared && usedPrepared) throw new Error('一次预占不能复用为第二次渠道调用');
      if (prepared) { usedPrepared = true; return prepared; }
      return service.beginChat(route, req, owner);
    };
    // 创作者本机(ADR-092):平台不花钱,失败、取消一律释放(不进待核对,免得拦住全平台),也不算渠道的好坏(一个人的电脑离线不该让渠道冷却)
    const local = route.context.protocol === CREATOR_LOCAL_PROTOCOL;
    const track = async (id: string, usage?: TokenUsage, run?: LocalRun) => { await service.settleCall(route.context, id, usage, run); };
    const start = (id: string, req: ChatRequest) => service.claim(id, req.signal);
    const uncertain = (id: string) => service.uncertainCall(id);
    const notAccepted = (id: string, e: unknown) => service.releaseCall(id, e);
    const failed = (id: string, e: unknown) => local || isNotAccepted(e) ? notAccepted(id, e) : uncertain(id);
    const healthy = () => { if (!local) service.healthy(route.channelId); };
    const faulty = (e: unknown) => { if (!local) service.faulty(route.channelId, e); };
    const chat = async (req: ChatRequest, direct = false): Promise<ChatResult> => {
      const id = await begin(req), stop = await start(id, req);
      let out: ChatResult;
      try { out = await (direct && raw.chatDirect ? raw.chatDirect(req) : raw.chat(req)); }
      catch (e) { if (!req.signal?.aborted) faulty(e); await (req.signal?.aborted && !local ? uncertain(id) : failed(id, e)); stop(); throw e; }
      healthy();
      try { await track(id, out.usage, localRunOf(out)); return out; }
      catch (e) { await uncertain(id); throw e; } finally { stop(); }
    };
    return { name: raw.name, capabilities: () => raw.capabilities(), chat: req => chat(req),
      ...(raw.chatDirect ? { chatDirect: (req: ChatRequest) => chat(req, true) } : {}),
      async *stream(req) {
        const id = await begin(req), stop = await start(id, req); let done = false, answered = false, refused: unknown;
        try {
          for await (const event of raw.stream(req)) {
            if (!answered) { answered = true; healthy(); }
            if (event.type === 'done') { await track(id, event.usage); done = true; }
            yield event;
          }
        } catch (e) {
          if (!answered && !req.signal?.aborted) { faulty(e); if (isNotAccepted(e)) refused = e; }
          throw e;
        }
        finally { stop(); if (!done) await (refused ? notAccepted(id, refused) : uncertain(id)); }
      },
    };
  }
}

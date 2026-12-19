/** 预占/结算统一门面。HTTP 映射留接线层,金额逻辑由 server/agent 共用 @actiwave/db/budget。 */
import { HttpException, Injectable } from '@nestjs/common';
import { createHash } from 'node:crypto';
import { and, eq, sql } from 'drizzle-orm';
import { cGenerationExecutions, type GenerationContext } from '@actiwave/db';
import { BudgetError, chatCost, markReservation, quote, recordFuseTrip, reserve, reserveGeneration, settle, type CallOrigin, type GenerationKind } from '@actiwave/db/budget';
import type { GenerationExecution, JobTransaction } from '@actiwave/db/jobs';
import { isNotAccepted, recordChannelFailure, recordChannelSuccess } from '@actiwave/db/ai';
import { contentBytes, type ChatRequest, type ChatResult, type LLMProvider, type TokenUsage } from '@actiwave/llm';
import { db } from '../../infra/db/client';
import { log } from '../../common/log';
export { windowStart } from '@actiwave/db/budget';
/** 一次文本调用要用的模型:适配器实例、渠道 id、模型标识和冻结的上下文(ADR-082) */
export interface MeteredRoute { provider: LLMProvider; channelId: string; modelKey: string; context: GenerationContext }
/** 谁发起、算在哪个作品、哪个技能;来源默认手动(小秘书发起的带上它这一轮的 id);poolTypeId 是创作者选的额度池 */
export interface CallOwner { userId?: string; projectId?: string; skill: string; origin?: CallOrigin; originRef?: string; poolTypeId?: string | null }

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
    try {
      return await db.transaction(async tx => {
        const [op] = await tx.insert(cGenerationExecutions).values({ projectId: owner.projectId ?? '', status: 'running', channelId: route.channelId, modelKey: route.modelKey,
          context: route.context, input: { skill: owner.skill, inputBytes, maxTokens: req.maxTokens,
            promptSha256: createHash('sha256').update(JSON.stringify(req.messages)).digest('hex') },
          leaseExpiresAt: new Date(Date.now() + 180_000), nextDispatchAt: new Date(Date.now() + 180_000) }).returning();
        const q = quote(route.context, 'chat', { inputBytes, maxTokens: req.maxTokens });
        await reserve(tx, { callId: op!.id, payerId: owner.userId, projectId: owner.projectId, skill: owner.skill, kind: 'chat',
          origin: owner.origin, originRef: owner.originRef, quote: q.milli, listMpt: q.listMpt, context: route.context, poolTypeId: owner.poolTypeId });
        return op!.id;
      });
    } catch (e) { this.rethrow(e); }
  }
  meteredProvider(route: MeteredRoute, owner: CallOwner, prepared?: string): LLMProvider {
    const service = this, raw = route.provider;
    let usedPrepared = false;
    const begin = async (req: ChatRequest) => {
      if (prepared && usedPrepared) throw new Error('一次预占不能复用为第二次渠道调用');
      if (prepared) { usedPrepared = true; return prepared; }
      return service.beginChat(route, req, owner);
    };
    const track = async (id: string, usage?: TokenUsage) => {
      const cost = chatCost(route.context, usage);
      await db.transaction(async tx => {
        await tx.select().from(cGenerationExecutions).where(eq(cGenerationExecutions.id, id)).for('update');
        if (cost === null) await markReservation(tx, id, 'needs_reconciliation', '渠道已返回但缺少 token 用量,费用待核对');
        else await settle(tx, id, cost.milli, cost);
        await tx.update(cGenerationExecutions).set({ status: cost === null ? 'needs_reconciliation' : 'succeeded', leaseExpiresAt: null, updatedAt: new Date() }).where(eq(cGenerationExecutions.id, id));
      });
    };
    const start = async (id: string, req: ChatRequest) => {
      if (req.signal?.aborted) {
        await db.transaction(async tx => { await markReservation(tx, id, 'released', '取消发生在渠道调用前'); await tx.update(cGenerationExecutions).set({ status: 'failed', leaseExpiresAt: null }).where(eq(cGenerationExecutions.id, id)); });
        req.signal.throwIfAborted();
      }
      const claimed = await db.update(cGenerationExecutions).set({ status: 'calling' }).where(and(eq(cGenerationExecutions.id, id), eq(cGenerationExecutions.status, 'running'), sql`${cGenerationExecutions.leaseExpiresAt} > now()`)).returning({ id: cGenerationExecutions.id });
      if (!claimed.length) throw new HttpException('调用预占已过期,请重新发起', 409);
      const timer = setInterval(() => { void db.update(cGenerationExecutions).set({ leaseExpiresAt: new Date(Date.now() + 180_000), heartbeatAt: new Date() })
        .where(and(eq(cGenerationExecutions.id, id), eq(cGenerationExecutions.status, 'calling'))).catch(() => {}); }, 10_000);
      return () => clearInterval(timer);
    };
    const uncertain = (id: string) => db.transaction(async tx => {
      await tx.select().from(cGenerationExecutions).where(eq(cGenerationExecutions.id, id)).for('update');
      await markReservation(tx, id, 'needs_reconciliation', '调用中断或响应/结算未确认,保留预占等待核对');
      await tx.update(cGenerationExecutions).set({ status: 'needs_reconciliation', leaseExpiresAt: null, updatedAt: new Date() })
        .where(eq(cGenerationExecutions.id, id));
    });
    // 渠道确定没收下请求(连不上、429、5xx,ADR-083):没发生费用,释放预占(技能接着换下一个模型),不进待核对
    const notAccepted = (id: string, e: unknown) => db.transaction(async tx => {
      await tx.select().from(cGenerationExecutions).where(eq(cGenerationExecutions.id, id)).for('update');
      await markReservation(tx, id, 'released', `渠道没收下请求:${(e instanceof Error ? e.message : String(e)).slice(0, 200)}`);
      await tx.update(cGenerationExecutions).set({ status: 'failed', error: e instanceof Error ? e.message.slice(0, 500) : String(e), leaseExpiresAt: null, updatedAt: new Date() })
        .where(eq(cGenerationExecutions.id, id));
    });
    const failed = (id: string, e: unknown) => isNotAccepted(e) ? notAccepted(id, e) : uncertain(id);
    // 渠道健康(ADR-082):渠道答上来记一次成功,连不上、429、5xx 记一次失败;记不上不影响这次调用
    const healthy = () => { void recordChannelSuccess(db, route.channelId).catch(e => log.warn(`渠道健康记录失败: ${String(e)}`)); };
    const faulty = (e: unknown) => { void recordChannelFailure(db, route.channelId, e).catch(err => log.warn(`渠道健康记录失败: ${String(err)}`)); };
    const chat = async (req: ChatRequest, direct = false): Promise<ChatResult> => {
      const id = await begin(req), stop = await start(id, req);
      let out: ChatResult;
      try { out = await (direct && raw.chatDirect ? raw.chatDirect(req) : raw.chat(req)); }
      catch (e) { if (!req.signal?.aborted) faulty(e); await (req.signal?.aborted ? uncertain(id) : failed(id, e)); stop(); throw e; }
      healthy();
      try { await track(id, out.usage); return out; }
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

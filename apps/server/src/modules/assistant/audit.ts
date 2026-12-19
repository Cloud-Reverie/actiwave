/**
 * 小秘书后台审计(ADR-090):每一轮一行,按用户、作品、时间、状态查;一轮的详情里有这一轮的消息、
 * 工具调用(带参数和给模型的结果原文)、记在它名下的改动集和它的模型调用(账本里 origin = assistant、origin_ref = 轮次 id)。
 * 只读;日期按 UTC 划分,和用量明细一致。
 * 每一轮的成本和点数按账本算(和用量明细同一本账):生成卡受理的图片、视频、配音在后台结算,轮次记录里存的是受理时的数,
 * 后来结算的不会回写到轮次上。点数实扣,没结算的按标价;成本只算已结算的。
 */
import { Injectable, NotFoundException } from "@nestjs/common";
import { and, asc, desc, eq, gte, lt, or, sql, type SQL } from "drizzle-orm";
import type { z } from "zod";
import type { AssistantAuditPage, AssistantAuditQuerySchema, AssistantAuditRun, AssistantAuditRunDetail } from "@actiwave/api";
import { cAssistantMessages, cAssistantRuns, cAssistantThreads, cProjects, users, type CAssistantRunRow } from "@actiwave/db";
import { db } from "../../infra/db/client";
import { UsageService } from "../llm/usage.service";
import { ChangesetService } from "./changesets";
import { auditMessages, runView } from "./views";

const DAY_MS = 86_400_000;
const dayStart = (day: string) => new Date(`${day}T00:00:00.000Z`);
const userName = sql<string>`coalesce(nullif(${users.nickname}, ''), ${users.username})`;

/** 账本里记在小秘书名下的调用,按轮次汇总:成本、小秘书对话的点数、别的技能(起草、翻译、生成)的点数 */
const spentByRun = sql`(select l.origin_ref,
    coalesce(sum(coalesce(l.cost_milli, 0)), 0) as milli,
    coalesce(sum(coalesce(l.charged_mpt, l.list_mpt, 0)) filter (where l.skill in ('assistant.chat', 'assistant.util')), 0) as chat_mpt,
    coalesce(sum(coalesce(l.charged_mpt, l.list_mpt, 0)) filter (where l.skill not in ('assistant.chat', 'assistant.util')), 0) as creation_mpt
  from c_ai_ledger l where l.origin = 'assistant' and l.origin_ref is not null group by l.origin_ref) as spent`;
const spentMilli = sql<string>`coalesce(spent.milli, 0)`;
const spentChatMpt = sql<string>`coalesce(spent.chat_mpt, 0)`;
const spentCreationMpt = sql<string>`coalesce(spent.creation_mpt, 0)`;
const spentJoin = sql`spent.origin_ref = ${cAssistantRuns.id}::text`;

/** 列表和详情共用的一行:轮次、创作者、作品、对话标题、用户说的话、工具调用数、改动集数 */
function rowsQuery() {
  return db.select({
    r: cAssistantRuns,
    userName,
    projectTitle: cProjects.title,
    threadTitle: cAssistantThreads.title,
    ask: sql<string | null>`(select m.text from c_assistant_messages m where m.run_id = ${cAssistantRuns.id} and m.role = 'user' order by m.seq limit 1)`,
    toolCalls: sql<number>`(select count(*)::int from c_assistant_messages m where m.run_id = ${cAssistantRuns.id} and m.role = 'toolResult')`,
    changesets: sql<number>`(select count(*)::int from c_assistant_changesets c where c.run_id = ${cAssistantRuns.id})`,
    spentMilli, spentChatMpt, spentCreationMpt,
  }).from(cAssistantRuns)
    .innerJoin(users, eq(users.id, cAssistantRuns.userId))
    .innerJoin(cAssistantThreads, eq(cAssistantThreads.id, cAssistantRuns.threadId))
    .leftJoin(cProjects, eq(cProjects.id, cAssistantRuns.projectId))
    .leftJoin(spentByRun, spentJoin);
}
type Row = Awaited<ReturnType<ReturnType<typeof rowsQuery>["where"]>>[number];

function auditRun(x: Row): AssistantAuditRun {
  const r: CAssistantRunRow = x.r;
  return {
    ...runView(r),
    costMilli: Number(x.spentMilli), chatMpt: Number(x.spentChatMpt), creationMpt: Number(x.spentCreationMpt),
    user: { id: r.userId, name: x.userName },
    project: r.projectId ? { id: r.projectId, title: x.projectTitle ?? "(已删除的作品)" } : null,
    threadTitle: x.threadTitle,
    ask: x.ask ?? "",
    toolCalls: Number(x.toolCalls),
    changesets: Number(x.changesets),
    worker: r.worker,
  };
}

@Injectable()
export class AssistantAudit {
  constructor(
    private readonly changesets: ChangesetService,
    private readonly usage: UsageService,
  ) {}

  async list(q: z.output<typeof AssistantAuditQuerySchema>): Promise<AssistantAuditPage> {
    const conds: SQL[] = [];
    if (q.from) conds.push(gte(cAssistantRuns.createdAt, dayStart(q.from)));
    if (q.to) conds.push(lt(cAssistantRuns.createdAt, new Date(dayStart(q.to).getTime() + DAY_MS)));
    if (q.userId) conds.push(eq(cAssistantRuns.userId, q.userId));
    if (q.projectId) conds.push(eq(cAssistantRuns.projectId, q.projectId));
    if (q.status) conds.push(eq(cAssistantRuns.status, q.status));
    if (q.q) {
      const like = `%${q.q.replace(/[%_\\]/g, (c) => `\\${c}`)}%`;
      conds.push(or(
        sql`${users.username} ilike ${like}`, sql`${users.nickname} ilike ${like}`, sql`${cProjects.title} ilike ${like}`,
        sql`${cAssistantThreads.title} ilike ${like}`, sql`${cAssistantRuns.id}::text ilike ${like}`,
        sql`exists (select 1 from ${cAssistantMessages} m where m.run_id = ${cAssistantRuns.id} and m.role = 'user' and m.text ilike ${like})`,
      )!);
    }
    const where = conds.length ? and(...conds) : undefined;
    const [sum] = await db.select({
      n: sql<number>`count(*)::int`,
      costMilli: sql<string>`coalesce(sum(${spentMilli}), 0)`,
      chatMpt: sql<string>`coalesce(sum(${spentChatMpt}), 0)`,
      creationMpt: sql<string>`coalesce(sum(${spentCreationMpt}), 0)`,
    }).from(cAssistantRuns)
      .innerJoin(users, eq(users.id, cAssistantRuns.userId))
      .innerJoin(cAssistantThreads, eq(cAssistantThreads.id, cAssistantRuns.threadId))
      .leftJoin(cProjects, eq(cProjects.id, cAssistantRuns.projectId))
      .leftJoin(spentByRun, spentJoin)
      .where(where);
    const rows = await rowsQuery().where(where).orderBy(desc(cAssistantRuns.createdAt), desc(cAssistantRuns.id))
      .limit(q.pageSize).offset((q.page - 1) * q.pageSize);
    return {
      items: rows.map(auditRun), total: sum?.n ?? 0, page: q.page, pageSize: q.pageSize,
      sum: { costMilli: Number(sum?.costMilli ?? 0), chatMpt: Number(sum?.chatMpt ?? 0), creationMpt: Number(sum?.creationMpt ?? 0) },
    };
  }

  async detail(id: string): Promise<AssistantAuditRunDetail> {
    const [row] = await rowsQuery().where(eq(cAssistantRuns.id, id));
    if (!row) throw new NotFoundException("这一轮不存在");
    const messages = await db.select().from(cAssistantMessages).where(eq(cAssistantMessages.runId, id)).orderBy(asc(cAssistantMessages.seq));
    const changesets = await this.changesets.forRun(id, row.r.projectId);
    const calls = await this.usage.ledger({ origin: "assistant", originRef: id, page: 1, pageSize: 500 });
    return {
      run: auditRun(row),
      promptVersion: row.r.promptVersion,
      limits: (row.r.limits ?? {}) as Record<string, unknown>,
      heartbeatAt: row.r.heartbeatAt?.toISOString() ?? null,
      messages: auditMessages(messages),
      changesets,
      // 账本按受理时间倒序,详情里按先后
      calls: [...calls.items].reverse(),
    };
  }
}

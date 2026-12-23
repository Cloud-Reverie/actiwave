import { Injectable, NotFoundException } from "@nestjs/common";
import { and, count, desc, eq, gte, isNotNull, isNull, sql } from "drizzle-orm";
import type { z } from "zod";
import type { WikiQuestion, WikiQuestionPage, WikiQuestionQuerySchema } from "@actiwave/api";
import { cWikiQuestions, users } from "@actiwave/db";
import { db } from "../../infra/db/client";

/** 同一个人的同一个问题,这么多天里只记一条 */
const REPEAT_DAYS = 30;

/** 在 Wiki 里没找到答案的问题(ADR-094):小秘书记下来,管理员看着补内容 */
@Injectable()
export class WikiQuestions {
  async add(userId: string, question: string): Promise<void> {
    const since = new Date(Date.now() - REPEAT_DAYS * 86_400_000);
    const [asked] = await db.select({ id: cWikiQuestions.id }).from(cWikiQuestions)
      .where(and(eq(cWikiQuestions.userId, userId), eq(cWikiQuestions.question, question), gte(cWikiQuestions.createdAt, since))).limit(1);
    if (!asked) await db.insert(cWikiQuestions).values({ userId, question });
  }

  async list(q: z.output<typeof WikiQuestionQuerySchema>): Promise<WikiQuestionPage> {
    const where = q.status === "open" ? isNull(cWikiQuestions.handledAt) : isNotNull(cWikiQuestions.handledAt);
    const [sum] = await db.select({ n: count() }).from(cWikiQuestions).where(where);
    const rows = await rowsQuery().where(where).orderBy(desc(cWikiQuestions.createdAt), desc(cWikiQuestions.id)).limit(q.pageSize).offset((q.page - 1) * q.pageSize);
    return { items: rows.map(view), total: sum?.n ?? 0, page: q.page, pageSize: q.pageSize };
  }

  async setHandled(id: string, handled: boolean): Promise<WikiQuestion> {
    await db.update(cWikiQuestions).set({ handledAt: handled ? new Date() : null }).where(eq(cWikiQuestions.id, id));
    const [row] = await rowsQuery().where(eq(cWikiQuestions.id, id));
    if (!row) throw new NotFoundException("这个问题不存在");
    return view(row);
  }
}

function rowsQuery() {
  return db.select({ w: cWikiQuestions, userName: sql<string | null>`coalesce(nullif(${users.nickname}, ''), ${users.username})` })
    .from(cWikiQuestions).leftJoin(users, eq(users.id, cWikiQuestions.userId));
}
type Row = Awaited<ReturnType<ReturnType<typeof rowsQuery>["where"]>>[number];

const view = ({ w, userName }: Row): WikiQuestion => ({
  id: w.id,
  question: w.question,
  user: w.userId ? { id: w.userId, name: userName ?? "" } : null,
  createdAt: w.createdAt.toISOString(),
  handledAt: w.handledAt?.toISOString() ?? null,
});

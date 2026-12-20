/**
 * 用量与对账(ADR-084):后台的总览、报表、明细、待核对与核对、渠道月度对账,创作端的我的用量和作品花费。
 * 明细读账本 c_ai_ledger,报表读按天汇总 c_ai_usage_daily(读之前先把有改动的日子重算一遍,和 agent 的定时重算共用一把锁)。
 * 日期一律按 UTC 分日(和保险丝、套餐的每日发放一致);渠道对账按北京时间分月(和渠道账单一致)。
 * 后台看成本和点数,创作端只看点数(ADR-085)。
 */
import { HttpException, Injectable, NotFoundException } from "@nestjs/common";
import { and, desc, eq, gte, inArray, lt, or, sql, type SQL } from "drizzle-orm";
import {
  cAiAdjustments, cAiChannelBills, cAiChannelMonths, cAiChannels, cAiConfigChanges, cAiCreditMoves, cAiLedger, cAiModels, cAiPlans, cAiPools,
  cAiPoolTypes, cGenerationExecutions, cProjects, users, type CAiChannelRow, type LedgerUsage,
} from "@actiwave/db";
import { BudgetError, CREATOR_LOCAL_PROTOCOL, fuseSnapshot, reconcile, refreshUsageDaily } from "@actiwave/db/budget";
import { discounted } from "@actiwave/db/price";
import { beijingDay, refreshChannelBills, type BillReader } from "@actiwave/db/ai";
import { cnyMilliToMicro, UNIT_LABEL, type PriceTable } from "@actiwave/db/price";
import { skillOf } from "@actiwave/db/skills";
import { channelBillApi, fetchAicloudBills, yuanToMicro } from "@actiwave/llm";
import type {
  CategoryMilli, ChannelBills, ChannelMonthInput, CreditEvent, LedgerDetail, LedgerEntry, LedgerPage, LedgerQuerySchema, ModelBill, MyUsage, MyUsageQuerySchema,
  PendingList, ReconcileInput, TaskSpend, UsageAlert, UsageGroup, UsageGroupRow, UsageOverview, UsageReport, UsageReportQuerySchema,
  UsageState, WorkSpend,
} from "@actiwave/api";
import type { z } from "zod";
import { db } from "../../infra/db/client";
import { decryptApiKey } from "./ai-config.service";

type LedgerRow = typeof cAiLedger.$inferSelect;
const DAY_MS = 86_400_000;
/** 预占超过这么久还没结束,列进待核对 */
const STALE_HELD_MS = 30 * 60_000;

const userName = sql<string | null>`coalesce(nullif(${users.nickname}, ''), ${users.username})`;
const utcDay = (at: Date) => at.toISOString().slice(0, 10);
const dayStart = (day: string) => new Date(`${day}T00:00:00.000Z`);
const addDays = (day: string, n: number) => utcDay(new Date(dayStart(day).getTime() + n * DAY_MS));

/** 技能所属的类别(报表的色块);清单外的旧技能按模态归 */
export function categoryOf(skill: string, kind: string): keyof CategoryMilli {
  const c = skillOf(skill)?.category;
  if (c) return c;
  return kind === "image" ? "image" : kind === "video" ? "video" : kind === "audio" ? "voice" : "text";
}
const emptyCategories = (): CategoryMilli => ({ text: 0, image: 0, video: 0, voice: 0, assistant: 0 });

/** 账本状态 + 调用状态 → 给人看的状态 */
function stateOf(status: LedgerRow["status"], callStatus: string | null): UsageState {
  if (status === "held") return callStatus === "materializing" ? "retrieving" : "running";
  return status;
}

/** 规格摘要:视频「720p · 5 秒」,图片「1 张」,配音「1,204 字」;文本不出 token */
function specOf(kind: string, usage: LedgerUsage | null, input: Record<string, unknown> | null): string | null {
  const applied = (input?.appliedRequest ?? {}) as { durationSec?: number; resolution?: string; characters?: number };
  if (kind === "video") {
    const d = usage?.durationSec ?? applied.durationSec ?? (typeof input?.durationSec === "number" ? input.durationSec : undefined);
    const r = usage?.resolution ?? applied.resolution ?? (typeof input?.resolution === "string" ? input.resolution : undefined);
    const parts = [r, d != null ? `${d} 秒` : null].filter(Boolean);
    return parts.length ? parts.join(" · ") : null;
  }
  if (kind === "image") return `${usage?.images ?? 1} 张`;
  if (kind === "audio") {
    const chars = usage?.chars ?? applied.characters ?? (typeof input?.text === "string" ? [...input.text].length : undefined);
    return chars != null ? `${chars.toLocaleString("en-US")} 字` : null;
  }
  return null;
}

/** 成本按什么算的:用量 × 单价(单价按冻结的成本价目,渠道币种) */
function costBasis(usage: LedgerUsage | null, cost: PriceTable | undefined, currency: string | null): string | null {
  if (!usage || !cost) return null;
  const qty: Record<string, number | undefined> = { input_mtok: usage.inputTokens, output_mtok: usage.outputTokens, cache_read_mtok: usage.cacheReadTokens,
    cache_write_mtok: usage.cacheWriteTokens, second: usage.seconds, video_mtok: usage.videoTokens, clip: usage.clips, image: usage.images,
    kchar: usage.chars, call: usage.calls };
  const sign = currency === "USD" ? "$" : "¥";
  const parts = cost.flatMap((e) => {
    const q = qty[e.unit];
    if (!q) return [];
    const rate = e.tiers && usage.tier && e.tiers[usage.tier] != null ? e.tiers[usage.tier]! : e.price;
    if (rate == null) return [];
    const unit = UNIT_LABEL[e.unit].replace(/^每/, "");
    return [`${q.toLocaleString("en-US")} × ${sign}${(rate / 1e6).toLocaleString("en-US", { maximumFractionDigits: 6 })} / ${unit}${usage.tier && e.tiers ? `（${usage.tier}）` : ""}`];
  });
  return parts.length ? parts.join(" + ") : null;
}

const entrySelect = {
  l: cAiLedger,
  payerName: userName,
  projectTitle: cProjects.title,
  modelName: cAiModels.name,
  channelName: cAiChannels.name,
  channelProtocol: cAiChannels.protocol,
  callStatus: cGenerationExecutions.status,
  callInput: cGenerationExecutions.input,
  vendorTaskId: cGenerationExecutions.vendorTaskId,
  callError: cGenerationExecutions.error,
  callContext: cGenerationExecutions.context,
  poolName: cAiPoolTypes.name,
};
function entries() {
  return db.select(entrySelect).from(cAiLedger)
    .leftJoin(users, eq(users.id, cAiLedger.payerId))
    .leftJoin(cProjects, eq(cProjects.id, cAiLedger.projectId))
    .leftJoin(cAiModels, eq(cAiModels.key, cAiLedger.modelKey))
    .leftJoin(cAiChannels, eq(cAiChannels.id, cAiLedger.channelId))
    .leftJoin(cGenerationExecutions, eq(cGenerationExecutions.id, cAiLedger.callId))
    .leftJoin(cAiPoolTypes, eq(cAiPoolTypes.id, cAiLedger.poolTypeId));
}
type EntryRow = Awaited<ReturnType<ReturnType<typeof entries>["execute"]>>[number];

function toEntry(r: EntryRow): LedgerEntry {
  const l = r.l;
  const tried = Array.isArray(r.callInput?.triedModels) ? r.callInput.triedModels : [];
  return {
    id: l.id, callId: l.callId, acceptedAt: l.acceptedAt.toISOString(), settledAt: l.settledAt?.toISOString() ?? null,
    payer: l.payerId ? { id: l.payerId, name: r.payerName ?? "（已删除的用户）" } : null,
    project: l.projectId ? { id: l.projectId, title: r.projectTitle ?? "（已删除的作品）" } : null,
    skill: l.skill, kind: l.kind, modelKey: l.modelKey, modelName: r.modelName ?? (l.upstream || "未知模型"),
    channel: l.channelId ? { id: l.channelId, name: r.channelName ?? "" } : null,
    origin: l.origin, originRef: l.originRef, status: l.status, state: stateOf(l.status, r.callStatus),
    estimatedMilli: l.estimatedMilli, costMilli: l.costMilli, switched: tried.length > 0,
    spec: specOf(l.kind, l.usage, r.callInput ?? null), reason: l.reason,
    pool: l.poolTypeId ? { id: l.poolTypeId, name: r.poolName ?? "" } : null,
    listMpt: l.listMpt, heldMpt: l.heldMpt, chargedMpt: l.chargedMpt,
    discountPermille: discounted(1_000_000, l.modelDiscountPermille, l.poolDiscountPermille, l.planDiscountPermille) / 1000,
    local: r.channelProtocol === CREATOR_LOCAL_PROTOCOL
      ? {
          device: l.usage?.local?.device ?? null, model: l.usage?.local?.model ?? null, effort: l.usage?.local?.effort ?? null,
          ms: typeof l.usage?.local?.ms === "number" ? Math.round(l.usage.local.ms) : null,
          os: l.usage?.local?.os ?? null, link: l.usage?.local?.link ?? null, codex: l.usage?.local?.codex ?? null,
        }
      : null,
  };
}

/** 给人看的状态 → 账本条件 */
function stateWhere(state: UsageState): SQL {
  if (state === "running") return and(eq(cAiLedger.status, "held"), sql`coalesce(${cGenerationExecutions.status}::text, '') <> 'materializing'`)!;
  if (state === "retrieving") return and(eq(cAiLedger.status, "held"), eq(cGenerationExecutions.status, "materializing"))!;
  return eq(cAiLedger.status, state);
}

type ReportFilter = { channelId?: string; origin?: string; payerId?: string; projectId?: string };
const dailyFilter = (f: ReportFilter) => sql.join([
  sql`true`,
  ...(f.channelId ? [sql`d.channel_id = ${f.channelId}`] : []),
  ...(f.origin ? [sql`d.origin = ${f.origin}`] : []),
], sql` and `);

const GROUP_COLUMN: Record<UsageGroup, string> = { skill: "skill", model: "model_key", channel: "channel_id", payer: "payer_id", project: "project_id", pool: "pool_type_id" };

@Injectable()
export class UsageService {
  /** 报表、首页读汇总表之前先把有改动的日子重算(没改动时只是一次查询) */
  private refresh() { return refreshUsageDaily(db); }
  private async asOf(): Promise<string | null> {
    const [r] = await db.execute<{ at: string | null }>(sql`select max(refreshed_at) as at from c_ai_usage_daily`);
    return r?.at ? new Date(r.at).toISOString() : null;
  }

  // ---------- 首页 ----------

  async overview(now = new Date()): Promise<UsageOverview> {
    await this.refresh();
    const today = utcDay(now), monthStart = `${today.slice(0, 7)}-01`, since30 = addDays(today, -29);
    const [t] = await db.execute<{ cost: string; calls: number; undelivered: string; charged: string }>(sql`
      select coalesce(sum(cost_milli) filter (where status in ('settled', 'undelivered')), 0)::text as cost, count(*)::int as calls,
        coalesce(sum(cost_milli) filter (where status = 'undelivered'), 0)::text as undelivered,
        coalesce(sum(charged_mpt) filter (where status = 'settled'), 0)::text as charged
      from c_ai_ledger where accepted_at >= ${dayStart(today).toISOString()}`);
    const [m] = await db.execute<{ cost: string; calls: number; undelivered: string; charged: string; creators: number }>(sql`
      select coalesce(sum(cost_milli), 0)::text as cost, coalesce(sum(calls), 0)::int as calls, coalesce(sum(undelivered_milli), 0)::text as undelivered,
        coalesce(sum(charged_mpt), 0)::text as charged, (count(distinct payer_id) filter (where payer_id is not null))::int as creators
      from c_ai_usage_daily where day >= ${monthStart}::date`);
    const fuse = await db.transaction((tx) => fuseSnapshot(tx));
    const fuseToday = (i: "manual" | "assistant") => {
      const f = fuse.items.find((x) => x.initiator === i)!;
      return { limitMilli: f.limitMilli, usedMilli: f.spentMilli + f.heldMilli };
    };
    const [live] = await db.execute<{ held: string; running: number; retrieving: number; pending: number }>(sql`
      select coalesce(sum(l.estimated_milli), 0)::text as held,
        (count(*) filter (where l.status = 'held' and coalesce(e.status::text, '') <> 'materializing'))::int as running,
        (count(*) filter (where l.status = 'held' and e.status = 'materializing'))::int as retrieving,
        (count(*) filter (where l.status = 'needs_reconciliation'))::int as pending
      from c_ai_ledger l left join c_generation_executions e on e.id = l.call_id
      where l.status in ('held', 'needs_reconciliation')`);
    const days = await db.execute<{ day: string; skill: string; kind: string; cost: string }>(sql`
      select day::text as day, skill, kind::text as kind, sum(cost_milli)::text as cost from c_ai_usage_daily
      where day >= ${since30}::date group by 1, 2, 3`);
    const byDay = new Map<string, { costMilli: number; byCategory: CategoryMilli }>();
    for (let i = 0; i < 30; i++) byDay.set(addDays(since30, i), { costMilli: 0, byCategory: emptyCategories() });
    for (const r of days) {
      const slot = byDay.get(r.day);
      if (!slot) continue;
      slot.costMilli += Number(r.cost);
      slot.byCategory[categoryOf(r.skill, r.kind)] += Number(r.cost);
    }
    return {
      asOf: await this.asOf(),
      today: { costMilli: Number(t!.cost), calls: t!.calls, undeliveredMilli: Number(t!.undelivered), chargedMpt: Number(t!.charged),
        manual: fuseToday("manual"), assistant: fuseToday("assistant") },
      month: { costMilli: Number(m!.cost), calls: m!.calls, undeliveredMilli: Number(m!.undelivered), chargedMpt: Number(m!.charged), creators: m!.creators },
      inflight: { heldMilli: Number(live!.held), limitMilli: fuse.inflightLimitMilli, mode: fuse.mode,
        running: live!.running, retrieving: live!.retrieving, pending: live!.pending },
      alerts: await this.alerts(now),
      daily: [...byDay].map(([day, v]) => ({ day, ...v })),
      byModel: await this.groupRows("model", monthStart, today, {}),
      byPool: await this.groupRows("pool", monthStart, today, {}),
    };
  }

  /** 首页提醒:同一渠道一天多笔未交付、渠道失败率高或在冷却、单人单日花费异常、待核对 */
  private async alerts(now: Date): Promise<UsageAlert[]> {
    const out: UsageAlert[] = [];
    const today = dayStart(utcDay(now)).toISOString();
    const yuan = (milli: number) => `¥${(milli / 1000).toFixed(2)}`;
    for (const r of await db.execute<{ name: string; id: string; n: number; cost: string }>(sql`
      select c.name, c.id, count(*)::int as n, coalesce(sum(l.cost_milli), 0)::text as cost from c_ai_ledger l join c_ai_channels c on c.id = l.channel_id
      where l.status = 'undelivered' and l.accepted_at >= ${today} group by c.id, c.name having count(*) >= 2 order by n desc`)) {
      out.push({ kind: "undelivered", level: "danger", text: `未交付：${r.name} 今日 ${r.n} 笔「渠道已出结果、平台未取回」，成本 ${yuan(Number(r.cost))}，已全部退还创作者`,
        href: "/admin/llm/usage/bills" });
    }
    const since = new Date(now.getTime() - DAY_MS).toISOString();
    for (const r of await db.execute<{ name: string; id: string; calls: number; failed: number; cooling: boolean }>(sql`
      select c.name, c.id, count(l.id)::int as calls, (count(l.id) filter (where l.status in ('released', 'undelivered')))::int as failed,
        coalesce(c.cooldown_until > now(), false) as cooling
      from c_ai_channels c left join c_ai_ledger l on l.channel_id = c.id and l.accepted_at >= ${since}
      where c.enabled group by c.id, c.name, c.cooldown_until`)) {
      const rate = r.calls ? r.failed / r.calls : 0;
      if (r.cooling || (r.calls >= 5 && rate >= 0.2)) {
        out.push({ kind: "channel", level: "warning", href: "/admin/llm/channels",
          text: `${r.name} 近 24 小时失败率 ${(rate * 100).toFixed(1)}%（${r.failed} / ${r.calls}）${r.cooling ? "，当前冷却中" : ""}` });
      }
    }
    for (const r of await db.execute<{ id: string; name: string; today: string; avg: string }>(sql`
      with t as (select payer_id, sum(cost_milli) as cost from c_ai_ledger where accepted_at >= ${today} and status in ('settled', 'held', 'needs_reconciliation')
                 and payer_id is not null group by payer_id),
           w as (select payer_id, sum(charged_milli + held_milli) / 7.0 as avg from c_ai_usage_daily
                 where day >= (${today}::timestamptz at time zone 'UTC')::date - 7 and day < (${today}::timestamptz at time zone 'UTC')::date group by payer_id)
      select t.payer_id as id, coalesce(nullif(u.nickname, ''), u.username) as name, t.cost::text as today, coalesce(w.avg, 0)::text as avg
      from t join users u on u.id = t.payer_id left join w on w.payer_id = t.payer_id
      where t.cost >= 5000 and t.cost > 5 * coalesce(w.avg, 0)`)) {
      const avg = Number(r.avg);
      out.push({ kind: "user", level: "warning", href: `/admin/llm/usage/ledger?payerId=${r.id}`,
        text: `${r.name} 今日花费 ${yuan(Number(r.today))}${avg > 0 ? `，为近 7 天日均的 ${(Number(r.today) / avg).toFixed(1)} 倍` : "，近 7 天无花费"}` });
    }
    const fuse = await db.transaction((tx) => fuseSnapshot(tx));
    if (fuse.alertNearLimit) {
      for (const f of fuse.items) {
        const used = f.spentMilli + f.heldMilli;
        if (f.limitMilli > 0 && used >= f.limitMilli * 0.8) {
          out.push({ kind: "fuse", level: used >= f.limitMilli ? "danger" : "warning", href: "/admin/llm/usage/fuse",
            text: `平台保险丝：今日${f.initiator === "manual" ? "手动发起" : "小秘书发起"}的成本 ${yuan(used)}，已达上限 ${yuan(f.limitMilli)} 的 ${Math.floor((used / f.limitMilli) * 100)}%` });
        }
      }
    }
    const [p] = await db.execute<{ n: number }>(sql`select count(*)::int as n from c_ai_ledger where status = 'needs_reconciliation'`);
    if (p && p.n > 0) out.push({ kind: "pending", level: "warning", text: `${p.n} 笔调用结果不明，等待核对`, href: "/admin/llm/usage/pending" });
    return out;
  }

  // ---------- 报表 ----------

  async report(q: z.infer<typeof UsageReportQuerySchema>): Promise<UsageReport> {
    if (q.to < q.from) throw new HttpException("结束日期不能早于开始日期", 400);
    const span = Math.round((dayStart(q.to).getTime() - dayStart(q.from).getTime()) / DAY_MS) + 1;
    if (span > 731) throw new HttpException("一次最多看两年", 400);
    await this.refresh();
    const where = sql`d.day >= ${q.from}::date and d.day <= ${q.to}::date and ${dailyFilter(q)}`;
    const [t] = await db.execute<{ cost: string; charged: string; calls: number; failed: number; creators: number }>(sql`
      select coalesce(sum(cost_milli), 0)::text as cost, coalesce(sum(charged_mpt), 0)::text as charged, coalesce(sum(calls), 0)::int as calls,
        coalesce(sum(released + undelivered), 0)::int as failed,
        (count(distinct payer_id) filter (where payer_id is not null))::int as creators
      from c_ai_usage_daily d where ${where}`);
    const prevFrom = addDays(q.from, -span), prevTo = addDays(q.from, -1);
    const [prev] = await db.execute<{ cost: string }>(sql`
      select coalesce(sum(cost_milli), 0)::text as cost from c_ai_usage_daily d
      where d.day >= ${prevFrom}::date and d.day <= ${prevTo}::date and ${dailyFilter(q)}`);
    const unit = q.bucket === "month" ? sql.raw("'month'") : q.bucket === "week" ? sql.raw("'week'") : sql.raw("'day'");
    const rows = await db.execute<{ bucket: string; skill: string; kind: string; cost: string }>(sql`
      select date_trunc(${unit}, d.day)::date::text as bucket, skill, kind::text as kind, sum(cost_milli)::text as cost
      from c_ai_usage_daily d where ${where} group by 1, 2, 3`);
    const series = new Map<string, { costMilli: number; byCategory: CategoryMilli }>();
    // 区间里每个桶都占位(没用量的日子画 0)
    for (let day = q.from; day <= q.to; day = addDays(day, 1)) {
      const d = dayStart(day);
      const key = q.bucket === "month" ? `${day.slice(0, 7)}-01` : q.bucket === "week" ? addDays(day, -((d.getUTCDay() + 6) % 7)) : day;
      if (!series.has(key)) series.set(key, { costMilli: 0, byCategory: emptyCategories() });
    }
    for (const r of rows) {
      const slot = series.get(r.bucket) ?? { costMilli: 0, byCategory: emptyCategories() };
      slot.costMilli += Number(r.cost);
      slot.byCategory[categoryOf(r.skill, r.kind)] += Number(r.cost);
      series.set(r.bucket, slot);
    }
    return {
      asOf: await this.asOf(),
      totals: { costMilli: Number(t!.cost), chargedMpt: Number(t!.charged), calls: t!.calls, failed: t!.failed, creators: t!.creators, previousCostMilli: Number(prev!.cost) },
      series: [...series].sort(([a], [b]) => a.localeCompare(b)).map(([bucket, v]) => ({ bucket, ...v })),
      rows: await this.groupRows(q.group, q.from, q.to, q),
    };
  }

  /** 按一个维度汇总(从汇总表),名字再一次查齐 */
  private async groupRows(group: UsageGroup, from: string, to: string, filter: ReportFilter): Promise<UsageGroupRow[]> {
    const col = sql.raw(`d.${GROUP_COLUMN[group]}`);
    const rows = await db.execute<{ key: string | null; kind: string; calls: number; failed: number; cost: string; charged: string; undelivered: string;
      manual: string; batch: string; assistant: string }>(sql`
      select ${col}::text as key, min(kind::text) as kind, sum(calls)::int as calls, sum(released + undelivered)::int as failed,
        sum(cost_milli)::text as cost, sum(charged_mpt)::text as charged, sum(undelivered_milli)::text as undelivered,
        coalesce(sum(cost_milli) filter (where origin = 'manual'), 0)::text as manual,
        coalesce(sum(cost_milli) filter (where origin = 'batch'), 0)::text as batch,
        coalesce(sum(cost_milli) filter (where origin = 'assistant'), 0)::text as assistant
      from c_ai_usage_daily d where d.day >= ${from}::date and d.day <= ${to}::date and ${dailyFilter(filter)}
      group by 1 order by sum(cost_milli) desc, sum(calls) desc limit 200`);
    const keys = rows.map((r) => r.key).filter((k): k is string => !!k);
    const names = new Map<string, { name: string; sub: string | null }>();
    if (keys.length && group === "model") {
      for (const m of await db.select({ key: cAiModels.key, name: cAiModels.name, channel: cAiChannels.name }).from(cAiModels)
        .innerJoin(cAiChannels, eq(cAiChannels.id, cAiModels.channelId)).where(inArray(cAiModels.key, keys))) names.set(m.key, { name: m.name, sub: m.channel });
    } else if (keys.length && group === "channel") {
      for (const c of await db.select({ id: cAiChannels.id, name: cAiChannels.name, vendor: cAiChannels.vendor }).from(cAiChannels).where(inArray(cAiChannels.id, keys)))
        names.set(c.id, { name: c.name, sub: c.vendor || null });
    } else if (keys.length && group === "payer") {
      for (const u of await db.select({ id: users.id, name: userName, username: users.username }).from(users).where(inArray(users.id, keys)))
        names.set(u.id, { name: u.name ?? u.username, sub: `@${u.username}` });
    } else if (keys.length && group === "project") {
      for (const p of await db.select({ id: cProjects.id, title: cProjects.title }).from(cProjects).where(inArray(cProjects.id, keys))) names.set(p.id, { name: p.title, sub: null });
    } else if (keys.length && group === "pool") {
      for (const p of await db.select({ id: cAiPoolTypes.id, name: cAiPoolTypes.name, archivedAt: cAiPoolTypes.archivedAt }).from(cAiPoolTypes).where(inArray(cAiPoolTypes.id, keys)))
        names.set(p.id, { name: p.name, sub: p.archivedAt ? "已归档" : null });
    }
    return rows.map((r) => {
      const named = r.key ? names.get(r.key) : undefined;
      const name = group === "skill" ? skillOf(r.key ?? "")?.label ?? (r.key || "未知技能")
        : named?.name ?? (r.key ? (group === "model" ? r.key : group === "payer" ? "（已删除的用户）" : group === "project" ? "（已删除的作品）" : "（已删除的渠道）")
          : group === "payer" ? "平台" : group === "project" ? "不属于作品" : group === "pool" ? "不扣点（平台发起、旧记录）" : "旧记录（无模型）");
      return { key: r.key ?? "", name, sub: group === "skill" ? r.key : named?.sub ?? null, calls: r.calls, failed: r.failed,
        costMilli: Number(r.cost), chargedMpt: Number(r.charged), undeliveredMilli: Number(r.undelivered), manualMilli: Number(r.manual), batchMilli: Number(r.batch),
        assistantMilli: Number(r.assistant) };
    });
  }

  // ---------- 明细 ----------

  async ledger(q: z.infer<typeof LedgerQuerySchema>): Promise<LedgerPage> {
    const conds: SQL[] = [];
    if (q.from) conds.push(gte(cAiLedger.acceptedAt, dayStart(q.from)));
    if (q.to) conds.push(lt(cAiLedger.acceptedAt, dayStart(addDays(q.to, 1))));
    if (q.skill) conds.push(eq(cAiLedger.skill, q.skill));
    if (q.modelKey) conds.push(eq(cAiLedger.modelKey, q.modelKey));
    if (q.origin) conds.push(eq(cAiLedger.origin, q.origin));
    if (q.originRef) conds.push(eq(cAiLedger.originRef, q.originRef));
    if (q.state) conds.push(stateWhere(q.state));
    if (q.channelId) conds.push(eq(cAiLedger.channelId, q.channelId));
    if (q.payerId) conds.push(eq(cAiLedger.payerId, q.payerId));
    if (q.projectId) conds.push(eq(cAiLedger.projectId, q.projectId));
    if (q.q) {
      const like = `%${q.q.replace(/[%_\\]/g, (c) => `\\${c}`)}%`;
      conds.push(or(sql`${users.username} ilike ${like}`, sql`${users.nickname} ilike ${like}`, sql`${cProjects.title} ilike ${like}`,
        sql`${cAiLedger.id}::text ilike ${like}`, sql`${cAiLedger.callId}::text ilike ${like}`)!);
    }
    const where = conds.length ? and(...conds) : undefined;
    const [count] = await db.select({ n: sql<number>`count(*)::int` }).from(cAiLedger)
      .leftJoin(users, eq(users.id, cAiLedger.payerId)).leftJoin(cProjects, eq(cProjects.id, cAiLedger.projectId))
      .leftJoin(cGenerationExecutions, eq(cGenerationExecutions.id, cAiLedger.callId)).where(where);
    const rows = await entries().where(where).orderBy(desc(cAiLedger.acceptedAt), desc(cAiLedger.id))
      .limit(q.pageSize).offset((q.page - 1) * q.pageSize);
    return { items: rows.map(toEntry), total: count?.n ?? 0, page: q.page, pageSize: q.pageSize };
  }

  async detail(id: string): Promise<LedgerDetail> {
    const [r] = await entries().where(eq(cAiLedger.id, id));
    if (!r) throw new NotFoundException("账本记录不存在");
    const l = r.l;
    const [initiator] = l.initiatorId ? await db.select({ id: users.id, name: userName, username: users.username }).from(users).where(eq(users.id, l.initiatorId)) : [];
    const triedKeys = Array.isArray(r.callInput?.triedModels) ? (r.callInput.triedModels as unknown[]).filter((k): k is string => typeof k === "string") : [];
    const triedNames = triedKeys.length ? new Map((await db.select({ key: cAiModels.key, name: cAiModels.name }).from(cAiModels)
      .where(inArray(cAiModels.key, triedKeys))).map((m) => [m.key, m.name])) : new Map<string, string>();
    const adjustments = l.callId ? await db.select({ a: cAiAdjustments, actorName: userName }).from(cAiAdjustments)
      .leftJoin(users, eq(users.id, cAiAdjustments.actorId)).where(eq(cAiAdjustments.callId, l.callId)).orderBy(cAiAdjustments.createdAt) : [];
    return {
      ...toEntry(r),
      initiator: initiator ? { id: initiator.id, name: initiator.name ?? initiator.username } : null,
      upstream: l.upstream, callStatus: r.callStatus ?? null, vendorTaskId: r.vendorTaskId ?? null,
      triedModels: triedKeys.map((k) => triedNames.get(k) ?? k),
      currency: l.currency, costMicro: l.costMicro, costVersion: l.costVersion,
      costBasis: costBasis(l.usage, r.callContext?.costVersion === l.costVersion ? r.callContext?.cost : undefined, l.currency),
      mode: l.mode, wouldReject: l.wouldReject, error: r.callError ?? null,
      adjustments: adjustments.map(({ a, actorName }) => ({ id: a.id, actor: a.actorId ? { id: a.actorId, name: actorName ?? "（已删除的用户）" } : null,
        outcome: a.outcome, previousStatus: a.previousStatus, previousMilli: a.previousMilli, costMilli: a.costMilli, reason: a.reason,
        createdAt: a.createdAt.toISOString() })),
    };
  }

  // ---------- 待核对 ----------

  async pending(now = new Date()): Promise<PendingList> {
    const stale = new Date(now.getTime() - STALE_HELD_MS);
    const rows = await entries().where(or(eq(cAiLedger.status, "needs_reconciliation"),
      and(eq(cAiLedger.status, "held"), lt(cAiLedger.acceptedAt, stale))))
      .orderBy(cAiLedger.acceptedAt).limit(500);
    return {
      items: rows.map((r) => ({ ...toEntry(r), vendorTaskId: r.vendorTaskId ?? null, callStatus: r.callStatus ?? null, error: r.callError ?? null })),
      heldMilli: rows.reduce((n, r) => n + (r.l.estimatedMilli ?? 0), 0),
      heldMpt: rows.reduce((n, r) => n + (r.l.heldMpt ?? 0), 0),
      oldest: rows[0]?.l.acceptedAt.toISOString() ?? null,
    };
  }

  async reconcile(callId: string, actorId: string, input: ReconcileInput) {
    try {
      const a = await db.transaction((tx) => reconcile(tx, { callId, actorId, ...input }));
      const [l] = await db.select({ acceptedAt: cAiLedger.acceptedAt }).from(cAiLedger).where(eq(cAiLedger.callId, callId));
      if (l) await refreshUsageDaily(db, { days: [utcDay(l.acceptedAt)] });
      const [actor] = await db.select({ name: userName }).from(users).where(eq(users.id, actorId));
      return { id: a.id, actor: { id: actorId, name: actor?.name ?? "" }, outcome: a.outcome, previousStatus: a.previousStatus,
        previousMilli: a.previousMilli, costMilli: a.costMilli, reason: a.reason, createdAt: a.createdAt.toISOString() };
    } catch (e) {
      if (e instanceof BudgetError) throw new HttpException(e.message, e.status);
      throw e;
    }
  }

  // ---------- 渠道对账 ----------

  async bills(month: string): Promise<ChannelBills> {
    const first = `${month}-01`;
    const next = new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5, 7)), 1)).toISOString().slice(0, 10);
    // 渠道账单按北京时间分月:账本也按北京时间的受理日期归月
    const from = new Date(dayStart(first).getTime() - 8 * 3600_000), to = new Date(dayStart(next).getTime() - 8 * 3600_000);
    const channels = await db.select().from(cAiChannels).orderBy(cAiChannels.name);
    const recorded = await db.execute<{ channel_id: string; calls: number; micro: string; undelivered: string; legacy: string }>(sql`
      select channel_id, count(*)::int as calls,
        coalesce(sum(cost_micro) filter (where status in ('settled', 'undelivered') and cost_micro is not null), 0)::text as micro,
        coalesce(sum(cost_micro) filter (where status = 'undelivered' and cost_micro is not null), 0)::text as undelivered,
        coalesce(sum(cost_milli) filter (where status in ('settled', 'undelivered') and cost_micro is null), 0)::text as legacy
      from c_ai_ledger where channel_id is not null and accepted_at >= ${from.toISOString()} and accepted_at < ${to.toISOString()}
      group by channel_id`);
    const api = await db.execute<{ channel_id: string; micro: string; through: string }>(sql`
      select channel_id, sum(settled_micro)::text as micro, max(day)::text as through from c_ai_channel_bills
      where day >= ${first}::date and day < ${next}::date group by channel_id`);
    const months = await db.select().from(cAiChannelMonths).where(eq(cAiChannelMonths.month, first));
    const rows = channels.flatMap((c) => {
      const rec = recorded.find((r) => r.channel_id === c.id);
      const bill = api.find((r) => r.channel_id === c.id);
      const manual = months.find((m) => m.channelId === c.id);
      const billApi = channelBillApi(c.protocol, c.baseUrl);
      if (!rec && !bill && !manual && !c.enabled) return [];
      const recordedMicro = Number(rec?.micro ?? 0) + cnyMilliToMicro(Number(rec?.legacy ?? 0), c.currency);
      const billMicro = bill ? Number(bill.micro) : manual?.billMicro ?? null;
      return [{
        channel: { id: c.id, name: c.name }, vendor: c.vendor, currency: c.currency, billApi,
        billReadAt: c.billReadAt?.toISOString() ?? null, billError: c.billError,
        recordedMicro, undeliveredMicro: Number(rec?.undelivered ?? 0), calls: rec?.calls ?? 0,
        billMicro, billSource: bill ? "api" as const : manual?.billMicro != null ? "manual" as const : null,
        billThrough: bill?.through ?? null, balancedAt: manual?.balancedAt?.toISOString() ?? null, note: manual?.note ?? null,
      }];
    });
    const undelivered = await entries().where(and(eq(cAiLedger.status, "undelivered"), gte(cAiLedger.acceptedAt, from), lt(cAiLedger.acceptedAt, to)))
      .orderBy(desc(cAiLedger.acceptedAt)).limit(200);
    return { month, rows, undelivered: undelivered.map(toEntry) };
  }

  /**
   * 模型编辑页「对照渠道账单」:这个模型(渠道 + 上游模型名)这个月的账单合计、渠道报的单价,和平台记录的同月成本。
   * 账单按北京时间分月,账本也按北京时间的受理日期归月。
   */
  async modelBill(key: string, month: string): Promise<ModelBill> {
    const [row] = await db.select({ model: cAiModels, channel: cAiChannels }).from(cAiModels)
      .innerJoin(cAiChannels, eq(cAiChannels.id, cAiModels.channelId)).where(eq(cAiModels.key, key));
    if (!row) throw new NotFoundException("模型不存在");
    const { model, channel } = row;
    const first = `${month}-01`;
    const next = new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5, 7)), 1)).toISOString().slice(0, 10);
    const from = new Date(dayStart(first).getTime() - 8 * 3600_000), to = new Date(dayStart(next).getTime() - 8 * 3600_000);
    const lines = await db.select().from(cAiChannelBills)
      .where(and(eq(cAiChannelBills.channelId, channel.id), eq(cAiChannelBills.model, model.upstream), gte(cAiChannelBills.day, first), lt(cAiChannelBills.day, next)))
      .orderBy(desc(cAiChannelBills.day));
    const [rec] = await db.execute<{ calls: number; micro: string; legacy: string }>(sql`
      select count(*)::int as calls,
        coalesce(sum(cost_micro) filter (where status in ('settled', 'undelivered') and cost_micro is not null), 0)::text as micro,
        coalesce(sum(cost_milli) filter (where status in ('settled', 'undelivered') and cost_micro is null), 0)::text as legacy
      from c_ai_ledger where model_key = ${key} and channel_id = ${channel.id}
        and accepted_at >= ${from.toISOString()} and accepted_at < ${to.toISOString()}`);
    const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : Number(v) || 0);
    const price = (v: unknown) => {
      const o = v as { discounted?: unknown; original?: unknown } | null | undefined;
      const text = o?.discounted ?? o?.original;
      if (text === undefined || text === null) return undefined;
      try { return yuanToMicro(text); } catch { return undefined; }
    };
    let bill: ModelBill["bill"] = null;
    if (lines.length) {
      // 单价取最近一天报了的(渠道调价时以新的为准)
      const priced = lines.find((l) => l.usage.unitPrices);
      const raw = (priced?.usage.unitPrices ?? null) as Record<string, unknown> | null;
      const media = lines.find((l) => l.usage.mediaUnitPrice);
      const mediaMicro = media ? price(media.usage.mediaUnitPrice) : undefined;
      const unitPrices = raw ? Object.fromEntries(Object.entries({
        input: price(raw.input), output: price(raw.output), cacheRead: price(raw.cached_input), cacheWrite: price(raw.cache_write_input),
      }).filter(([, v]) => v !== undefined)) : null;
      bill = {
        requests: lines.reduce((a, l) => a + l.requests, 0),
        inputTokens: lines.reduce((a, l) => a + num(l.usage.inputTokens), 0),
        outputTokens: lines.reduce((a, l) => a + num(l.usage.outputTokens), 0),
        cachedTokens: lines.reduce((a, l) => a + num((l.usage.inputDetails as { cached_tokens?: unknown } | null)?.cached_tokens), 0),
        usage: lines.reduce((a, l) => a + num(l.usage.usage), 0),
        usageUnit: String(lines[0]!.usage.unit ?? ""),
        originalMicro: lines.reduce((a, l) => a + l.originalMicro, 0),
        settledMicro: lines.reduce((a, l) => a + l.settledMicro, 0),
        unitPrices,
        mediaUnit: mediaMicro !== undefined ? { micro: mediaMicro, spec: String(media!.usage.mediaPriceSpec ?? "") } : null,
      };
    }
    return {
      month, billApi: channelBillApi(channel.protocol, channel.baseUrl),
      billReadAt: channel.billReadAt?.toISOString() ?? null, billError: channel.billError,
      through: lines[0]?.day ?? null, bill,
      recorded: { calls: rec?.calls ?? 0, costMicro: Number(rec?.micro ?? 0) + cnyMilliToMicro(Number(rec?.legacy ?? 0), channel.currency) },
    };
  }

  async setMonth(channelId: string, month: string, actorId: string, input: ChannelMonthInput) {
    const [channel] = await db.select({ id: cAiChannels.id }).from(cAiChannels).where(eq(cAiChannels.id, channelId));
    if (!channel) throw new NotFoundException("渠道不存在");
    const first = `${month}-01`;
    const set = {
      ...(input.billMicro !== undefined ? { billMicro: input.billMicro } : {}),
      ...(input.balanced !== undefined ? { balancedAt: input.balanced ? new Date() : null, balancedBy: input.balanced ? actorId : null } : {}),
      ...(input.note !== undefined ? { note: input.note || null } : {}),
      updatedAt: new Date(),
    };
    await db.insert(cAiChannelMonths).values({ channelId, month: first, ...set })
      .onConflictDoUpdate({ target: [cAiChannelMonths.channelId, cAiChannelMonths.month], set });
    return { ok: true };
  }

  /** 立即读取账单接口(本月和上月);bills 可以注入假的读取器(测试) */
  async refreshBills(reader: BillReader = serverBillReader()) {
    const results = await refreshChannelBills(db, reader);
    return { channels: results.map((r) => ({ channel: { id: r.channel.id, name: r.channel.name }, rows: r.rows, error: r.error })) };
  }

  // ---------- 创作端 ----------

  async myUsage(userId: string, q: z.infer<typeof MyUsageQuerySchema>, now = new Date()): Promise<MyUsage> {
    const pageSize = 50;
    const since = new Date(dayStart(utcDay(now)).getTime() - (q.days - 1) * DAY_MS);
    const typeWhere = q.type === "assistant" ? sql`${cAiLedger.origin} = 'assistant'`
      : q.type === "text" ? sql`${cAiLedger.kind} = 'chat' and ${cAiLedger.origin} <> 'assistant'`
      : q.type === "generation" ? sql`${cAiLedger.kind} in ('image', 'video', 'audio')`
      : q.type === "credits" ? sql`false` : sql`true`;
    const where = and(eq(cAiLedger.payerId, userId), gte(cAiLedger.acceptedAt, since), typeWhere);
    const [sum] = await db.select({
      n: sql<number>`count(*)::int`,
      used: sql<string>`coalesce(sum(${cAiLedger.chargedMpt}) filter (where ${cAiLedger.status} = 'settled'), 0)::text`,
      held: sql<string>`coalesce(sum(${cAiLedger.heldMpt}) filter (where ${cAiLedger.status} in ('held', 'needs_reconciliation')), 0)::text`,
      refunded: sql<string>`coalesce(sum(${cAiLedger.heldMpt}) filter (where ${cAiLedger.status} = 'undelivered'), 0)::text`,
    }).from(cAiLedger).where(where);
    const rows = q.type === "credits" ? [] : await entries().where(where).orderBy(desc(cAiLedger.acceptedAt), desc(cAiLedger.id)).limit(pageSize).offset((q.page - 1) * pageSize);
    return {
      items: rows.map((r) => {
        const { payer: _p, channel: _c, reason: _r, estimatedMilli: _e, costMilli: _m, ...rest } = toEntry(r);
        return rest;
      }),
      total: sum?.n ?? 0, page: q.page, pageSize,
      events: q.page === 1 && (q.type === "all" || q.type === "credits") ? await this.creditEvents(userId, since) : [],
      usedMpt: Number(sum?.used ?? 0), heldMpt: Number(sum?.held ?? 0), refundedMpt: Number(sum?.refunded ?? 0),
    };
  }

  /**
   * 点数的发放与调整(「我的额度」的明细里和调用混排):套餐每期发放、赠送这类独立池、平台补偿、
   * 未交付退还进常驻补偿池、后台加减和收回赠送。按时间倒序,最多 200 条。
   */
  private async creditEvents(userId: string, since: Date): Promise<CreditEvent[]> {
    const out: CreditEvent[] = [];
    const grants = await db.select({ pool: cAiPools, typeName: cAiPoolTypes.name, planName: cAiPlans.name }).from(cAiPools)
      .innerJoin(cAiPoolTypes, eq(cAiPoolTypes.id, cAiPools.poolTypeId)).leftJoin(cAiPlans, eq(cAiPlans.id, cAiPools.planId))
      .where(and(eq(cAiPools.userId, userId), sql`${cAiPools.source} <> 'compensation'`, gte(cAiPools.startsAt, since), lt(cAiPools.startsAt, new Date())))
      .orderBy(desc(cAiPools.startsAt)).limit(200);
    const periodLabel = { daily: "每日发放", weekly: "每周发放", monthly: "每月发放" } as const;
    for (const g of grants) {
      const p = g.pool;
      const plan = p.source === "plan";
      out.push({ at: p.startsAt.toISOString(), kind: plan ? "plan" : "gift", label: plan ? periodLabel[p.period ?? "daily"] : p.source === "purchase" ? "加购" : p.source === "event" ? "活动赠送" : "赠送",
        sub: plan ? g.planName ?? null : p.reason, pool: { id: p.poolTypeId, name: g.typeName }, amountMpt: p.grantedMpt });
    }
    const moves = await db.select({ m: cAiCreditMoves, source: cAiPools.source, poolTypeId: cAiPools.poolTypeId, typeName: cAiPoolTypes.name,
      target: cAiConfigChanges.target, reason: cAiConfigChanges.reason }).from(cAiCreditMoves)
      .innerJoin(cAiPools, eq(cAiPools.id, cAiCreditMoves.poolId)).innerJoin(cAiPoolTypes, eq(cAiPoolTypes.id, cAiPools.poolTypeId))
      .leftJoin(cAiConfigChanges, eq(cAiConfigChanges.id, cAiCreditMoves.changeId))
      .where(and(eq(cAiPools.userId, userId), gte(cAiCreditMoves.createdAt, since),
        or(eq(cAiCreditMoves.kind, "adjust"), and(eq(cAiCreditMoves.kind, "refund"), eq(cAiPools.source, "compensation")))))
      .orderBy(desc(cAiCreditMoves.createdAt)).limit(200);
    for (const r of moves) {
      const kind: CreditEvent["kind"] = r.m.kind === "refund" ? "refund" : r.target === "compensation" ? "compensation" : r.target === "gift_revoke" ? "revoke" : "adjust";
      const label = { refund: "未交付退还", compensation: "平台补偿", revoke: "收回赠送", adjust: "平台调整", plan: "", gift: "" }[kind];
      out.push({ at: r.m.createdAt.toISOString(), kind, label, sub: r.m.kind === "refund" ? r.m.note : r.reason || r.m.note,
        pool: { id: r.poolTypeId, name: r.typeName }, amountMpt: r.m.amountMpt });
    }
    return out.sort((a, b) => b.at.localeCompare(a.at)).slice(0, 200);
  }

  async workSpend(userId: string, projectId: string, days: number, now = new Date()): Promise<WorkSpend> {
    const [project] = await db.select({ id: cProjects.id }).from(cProjects).where(and(eq(cProjects.id, projectId), eq(cProjects.ownerId, userId)));
    if (!project) throw new NotFoundException("作品不存在");
    const since = days > 0 ? new Date(dayStart(utcDay(now)).getTime() - (days - 1) * DAY_MS) : new Date(0);
    const rows = await db.execute<{ skill: string; calls: number; used: string; held: string; undelivered_calls: number; refunded: string }>(sql`
      select skill, count(*)::int as calls,
        coalesce(sum(charged_mpt) filter (where status = 'settled'), 0)::text as used,
        coalesce(sum(held_mpt) filter (where status in ('held', 'needs_reconciliation')), 0)::text as held,
        (count(*) filter (where status = 'undelivered'))::int as undelivered_calls,
        coalesce(sum(held_mpt) filter (where status = 'undelivered'), 0)::text as refunded
      from c_ai_ledger where project_id = ${projectId} and payer_id = ${userId} and accepted_at >= ${since.toISOString()}
      group by skill`);
    const pools = await db.execute<{ id: string; name: string; kind: string; used: string }>(sql`
      select t.id, t.name, t.kind, sum(l.charged_mpt)::text as used
      from c_ai_ledger l join c_ai_pools p on p.id = l.pool_id join c_ai_pool_types t on t.id = p.pool_type_id
      where l.project_id = ${projectId} and l.payer_id = ${userId} and l.accepted_at >= ${since.toISOString()} and l.status = 'settled'
      group by t.id, t.name, t.kind order by sum(l.charged_mpt) desc`);
    return {
      byPool: pools.filter((p) => Number(p.used) > 0).map((p) => ({ id: p.id, name: p.name, kind: p.kind === "compensation" ? "compensation" as const : "normal" as const, usedMpt: Number(p.used) })),
      usedMpt: rows.reduce((n, r) => n + Number(r.used), 0),
      heldMpt: rows.reduce((n, r) => n + Number(r.held), 0),
      calls: rows.reduce((n, r) => n + r.calls, 0),
      bySkill: rows.filter((r) => Number(r.used) > 0 || r.calls > 0).map((r) => ({ skill: r.skill, calls: r.calls, usedMpt: Number(r.used) }))
        .sort((a, b) => b.usedMpt - a.usedMpt || b.calls - a.calls),
      undelivered: { calls: rows.reduce((n, r) => n + r.undelivered_calls, 0), refundedMpt: rows.reduce((n, r) => n + Number(r.refunded), 0) },
    };
  }

  /** 任务队列每行的花费:按资产汇总它的调用(图组每个槽位、每次重试各一次调用) */
  async taskSpend(assetIds: string[]): Promise<Map<string, TaskSpend>> {
    const out = new Map<string, TaskSpend>();
    if (!assetIds.length) return out;
    const rows = await db.select({ assetId: cGenerationExecutions.assetId, status: cAiLedger.status, callStatus: cGenerationExecutions.status,
      held: cAiLedger.heldMpt, charged: cAiLedger.chargedMpt, input: cGenerationExecutions.input, poolName: cAiPoolTypes.name })
      .from(cAiLedger).innerJoin(cGenerationExecutions, eq(cGenerationExecutions.id, cAiLedger.callId))
      .leftJoin(cAiPools, eq(cAiPools.id, cAiLedger.poolId))
      .leftJoin(cAiPoolTypes, eq(cAiPoolTypes.id, cAiPools.poolTypeId))
      .where(inArray(cGenerationExecutions.assetId, assetIds))
      .orderBy(cAiLedger.acceptedAt);
    const rank: UsageState[] = ["needs_reconciliation", "running", "retrieving", "undelivered", "settled", "released"];
    for (const r of rows) {
      if (!r.assetId) continue;
      const s = out.get(r.assetId) ?? { state: "released" as UsageState, heldMpt: 0, usedMpt: 0, refundedMpt: 0, switched: false, pool: null };
      // 多次调用(重试、图组槽位)各自挑池时显示最后一次的
      if (r.poolName) s.pool = r.poolName;
      const state = stateOf(r.status, r.callStatus);
      if (rank.indexOf(state) < rank.indexOf(s.state)) s.state = state;
      if (r.status === "held" || r.status === "needs_reconciliation") s.heldMpt += r.held ?? 0;
      if (r.status === "settled") s.usedMpt += r.charged ?? 0;
      if (r.status === "undelivered") s.refundedMpt += r.held ?? 0;
      if (Array.isArray(r.input?.triedModels) && r.input.triedModels.length) s.switched = true;
      out.set(r.assetId, s);
    }
    return out;
  }
}

/** 服务端的账单读取器:密钥用 APP_SECRET 解开(和渠道测试连通一样) */
export function serverBillReader(fetchImpl?: typeof fetch): BillReader {
  return {
    supports: (c: CAiChannelRow) => c.enabled && channelBillApi(c.protocol, c.baseUrl),
    read: (c, from, to) => fetchAicloudBills({ baseUrl: c.baseUrl, apiKey: decryptApiKey(c.apiKeyEnc), from, to, fetch: fetchImpl }),
  };
}

export { beijingDay };

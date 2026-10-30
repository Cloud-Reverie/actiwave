/**
 * 配额服务(ADR-041 成本闸门):c_llm_budgets 窗口求值 + 消耗统计 + 熔断判定。
 *
 * 设计要点(可扩展性约束):
 * - 周期是数据(daily/weekly/monthly 枚举),自然日历对齐(date_trunc,UTC);
 * - 作用域三级:platform(兜底) < tier(会员档) < user(覆盖/特批);求值平台行独立约束;个人窗口逐周期取 user 命中行 >
 *   tier 命中行,多窗口并存时任一超限即拒;
 * - tierKeyOf 是会员体系唯一接缝:现在以角色映射(creator=高配档),将来会员表上线
 *   只改这一个函数 + 插配置行,检查逻辑零改动;
 * - 配置行缓存 60s:配额不追求强一致,防的是刷爆不是精确计费。
 */
import { HttpException, Injectable } from "@nestjs/common";
import { and, eq, gte, sql } from "drizzle-orm";
import { cLlmBudgets, cLlmUsage, roles, userRoles } from "@actiwave/db";
import { db } from "../../infra/db/client";
import { log } from "../../common/log";

export interface BudgetRow {
  scope: "platform" | "tier" | "user";
  scopeKey: string;
  period: "daily" | "weekly" | "monthly";
  limitMilli: number;
}

const PERIOD_LABEL: Record<BudgetRow["period"], string> = {
  daily: "今日",
  weekly: "本周",
  monthly: "本月",
};

@Injectable()
export class QuotaService {
  private cache: { at: number; rows: BudgetRow[] } | null = null;
  private static readonly CACHE_MS = 60_000;

  /** 熔断判定:任一适用窗口超限抛 403(个人/tier)或 503(平台);全部未超静默返回 */
  async assertAllowed(userId?: string): Promise<void> {
    const rows = await this.enabledBudgets();
    if (rows.length === 0) return;
    const tier = userId ? await this.tierKeyOf(userId) : null;
    // 平台总额独立生效;个人规则按周期选择 user > tier。
    const applicable = rows.filter(
      (r) =>
        (userId && r.scope === "user" && r.scopeKey === userId) ||
        (tier && r.scope === "tier" && r.scopeKey === tier &&
          !rows.some((u) => u.scope === 'user' && u.scopeKey === userId && u.period === r.period)) ||
        r.scope === "platform",
    );
    for (const row of applicable) {
      const spent = await this.spentMilli(row, userId ?? null);
      if (spent >= row.limitMilli) {
        const isPlatform = row.scope === "platform";
        log.warn(`配额熔断`, { scope: row.scope, period: row.period, spent, limit: row.limitMilli, userId: userId ?? null });
        throw new HttpException(
          isPlatform
            ? `平台${PERIOD_LABEL[row.period]}生成额度已用完,请额度重置后再试`
            : `你的${PERIOD_LABEL[row.period]}生成额度已用完,请额度重置后再试或升级会员`,
          isPlatform ? 503 : 403,
        );
      }
    }
  }

  /** 各启用窗口的当前消耗(admin 预算面板用;platform 汇总,其余行给配置值) */
  async snapshot(): Promise<Array<BudgetRow & { spentMilli: number | null }>> {
    const rows = await this.enabledBudgets();
    return Promise.all(
      rows.map(async (r) => ({
        ...r,
        // 平台窗口给全平台消耗;user/tier 行是「每人限额」语义,单值消耗无意义
        spentMilli: r.scope === "platform" ? await this.spentMilli(r, null) : null,
      })),
    );
  }

  private async enabledBudgets(): Promise<BudgetRow[]> {
    if (this.cache && Date.now() - this.cache.at < QuotaService.CACHE_MS) {
      return this.cache.rows;
    }
    const rows = await db
      .select({
        scope: cLlmBudgets.scope,
        scopeKey: cLlmBudgets.scopeKey,
        period: cLlmBudgets.period,
        limitMilli: cLlmBudgets.limitMilli,
      })
      .from(cLlmBudgets)
      .where(eq(cLlmBudgets.enabled, true));
    this.cache = { at: Date.now(), rows };
    return rows;
  }

  /** 窗口内消耗(毫元):平台行=全量 sum,user/tier 行=该用户 sum */
  private async spentMilli(row: BudgetRow, userId: string | null): Promise<number> {
    const since = windowStart(row.period);
    const conditions = [gte(cLlmUsage.createdAt, since)];
    if (row.scope !== "platform") {
      if (!userId) return 0;
      conditions.push(eq(cLlmUsage.userId, userId));
    }
    const [agg] = await db
      .select({ total: sql<number>`coalesce(sum(${cLlmUsage.costMilli}), 0)`.mapWith(Number) })
      .from(cLlmUsage)
      .where(and(...conditions));
    return agg?.total ?? 0;
  }

  /** 会员体系接缝(ADR-041):tier 档位键。现为角色映射(有 creator 角色=高配档);
   *  会员表上线后改为查会员档位,配置行与检查逻辑均不动。 */
  private async tierKeyOf(userId: string): Promise<string> {
    const rows = await db
      .select({ key: roles.key })
      .from(userRoles)
      .innerJoin(roles, eq(roles.id, userRoles.roleId))
      .where(eq(userRoles.userId, userId));
    return rows.some((r) => r.key === "creator") ? "creator" : "free";
  }
}

/** 周期窗口起点(自然日历,UTC):daily=日初 / weekly=周一初 / monthly=月初 */
export function windowStart(period: BudgetRow["period"]): Date {
  const now = new Date();
  const y = now.getUTCFullYear();
  const m = now.getUTCMonth();
  const d = now.getUTCDate();
  if (period === "daily") return new Date(Date.UTC(y, m, d));
  if (period === "monthly") return new Date(Date.UTC(y, m, 1));
  // weekly:周一为周初(getUTCDay 周日=0 → 回退 6 天)
  const day = (now.getUTCDay() + 6) % 7;
  return new Date(Date.UTC(y, m, d - day));
}

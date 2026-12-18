/**
 * 计费改造第四期的内容迁移步骤(ADR-085):旧限额换成套餐与额度池,删掉旧表。在第三期(账本)之后跑。
 *  1. 平台开关 c_budget_control 的模式和在途上限、c_llm_budgets 里平台每日上限(启用的)搬进 c_ai_control
 *     (平台每日上限成为「手动发起」那道保险丝;小秘书发起那道用迁移 0053 的默认值)。个人、档位限额不再使用,只记下条数。
 *  2. 现有的创作者(有 creator 角色、还没有套餐的)加入新用户默认套餐(迁移 0053 写的「内测创作者」),记一条后台改动;
 *     没开通创作者的用户不分配套餐。
 *  3. 旧账补点数:第四期之前受理的调用没挂额度池,按成本 1:1(系数 1)折出标价点数、预占点数和实扣点数,只用于明细显示,
 *     不动任何额度池余额。按天汇总清空,agent 下一次重算时从账本全部重算(带上点数和额度池类型)。
 *  4. 所有模型按现在的售价设置出第一版售价(c_ai_prices)。
 *  5. 删掉 c_llm_budgets、c_budget_control 和两个枚举;拿掉旧的创作端额度接口的权限规则。
 */
import { priceVersion, saleOf } from "@actiwave/db/ai";
import type { CAiModelRow } from "@actiwave/db";
import type { Currency, PriceTable } from "@actiwave/db/price";
import type { MigrationTx, StepReport } from "./storyboard-rework";
import { tableExists } from "./ai-models";

const jsonText = (v: unknown) => JSON.stringify(v);

export async function migratePlans(tx: MigrationTx, opts: { write: boolean }): Promise<StepReport & { notes: string[] }> {
  const counts: Record<string, number> = {};
  const failures: string[] = [];
  const notes: string[] = [];
  const [control] = await tx<Array<{ new_user_plan_id: string | null; usd_rate_permille: number; sale_coefficient_permille: number }>>`
    select new_user_plan_id, usd_rate_permille, sale_coefficient_permille from c_ai_control where id = 'global'`;
  if (!control) return { counts, failures: ["c_ai_control 没有平台开关行(迁移 0053 应已写入)"], notes };
  const [plan] = control.new_user_plan_id
    ? await tx<Array<{ id: string; name: string }>>`select id, name from c_ai_plans where id = ${control.new_user_plan_id}`
    : [];
  if (!plan) failures.push("没有新用户默认套餐(迁移 0053 应已写入「内测创作者」)");

  const legacy = await tableExists(tx, "c_llm_budgets");
  let platformDaily: number | null = null;
  let oldControl: { mode: string; inflight_limit_milli: string } | undefined;
  if (legacy) {
    [oldControl] = await tx<Array<{ mode: string; inflight_limit_milli: string }>>`select mode::text as mode, inflight_limit_milli::text from c_budget_control where id = 'global'`;
    const budgets = await tx<Array<{ scope: string; scope_key: string; period: string; limit_milli: string; enabled: boolean }>>`
      select scope::text as scope, scope_key, period::text as period, limit_milli::text, enabled from c_llm_budgets order by scope, scope_key, period`;
    const daily = budgets.find((b) => b.scope === "platform" && b.period === "daily" && b.enabled);
    platformDaily = daily ? Number(daily.limit_milli) : null;
    counts["旧限额:平台"] = budgets.filter((b) => b.scope === "platform").length;
    counts["旧限额:档位与个人(不再使用)"] = budgets.filter((b) => b.scope !== "platform").length;
    notes.push(`平台开关:${oldControl ? `${oldControl.mode === "enforce" ? "强制" : "影子"}模式,在途上限 ${(Number(oldControl.inflight_limit_milli) / 1000).toFixed(2)} 元` : "没有旧开关行,用默认值"}`
      + `;手动发起每日上限 ${platformDaily !== null ? `${(platformDaily / 1000).toFixed(2)} 元(来自旧的平台每日上限)` : "用默认值 50 元"}`);
    for (const b of budgets.filter((x) => x.scope !== "platform")) {
      notes.push(`不再使用的旧限额:${b.scope}${b.scope_key ? `/${b.scope_key}` : ""} ${b.period} ${(Number(b.limit_milli) / 1000).toFixed(2)} 元${b.enabled ? "" : "(已停用)"}`);
    }
  }

  const [creators] = await tx<Array<{ n: number }>>`
    select count(distinct ur.user_id)::int as n from user_roles ur join roles r on r.id = ur.role_id
    where r.key = 'creator' and not exists (select 1 from c_ai_user_plans p where p.user_id = ur.user_id)`;
  counts[`加入「${plan?.name ?? "新用户默认套餐"}」的创作者`] = creators!.n;
  const [ledger] = await tx<Array<{ n: number }>>`
    select count(*)::int as n from c_ai_ledger where list_mpt is null and pool_id is null and coalesce(cost_milli, estimated_milli) is not null`;
  counts["旧账补点数"] = ledger!.n;
  const models = await tx<Array<{ key: string; cost: PriceTable; price_mode: CAiModelRow["priceMode"]; price_coefficient_permille: number | null;
    sale: PriceTable; sale_version: string; currency: Currency }>>`
    select m.key, m.cost, m.price_mode, m.price_coefficient_permille, m.sale, m.sale_version, c.currency
    from c_ai_models m join c_ai_channels c on c.id = m.channel_id order by m.key`;
  const settings = { saleCoefficientPermille: control.sale_coefficient_permille, usdRatePermille: control.usd_rate_permille };
  const repriced = models.flatMap((m) => {
    const sale = saleOf({ priceMode: m.price_mode, priceCoefficientPermille: m.price_coefficient_permille, sale: m.sale, cost: m.cost }, m.currency, settings);
    const version = priceVersion(sale);
    return version === m.sale_version ? [] : [{ m, sale, version }];
  });
  counts["出第一版售价的模型"] = repriced.length;
  if (!opts.write || failures.length) return { counts, failures, notes };

  // 1. 平台开关
  if (legacy) {
    await tx`
      update c_ai_control set
        mode = coalesce(${oldControl?.mode ?? null}::budget_mode, mode),
        inflight_limit_milli = coalesce(${oldControl ? Number(oldControl.inflight_limit_milli) : null}::bigint, inflight_limit_milli),
        manual_daily_limit_milli = coalesce(${platformDaily}::bigint, manual_daily_limit_milli),
        updated_at = now()
      where id = 'global'`;
  }
  // 2. 现有创作者加入新用户默认套餐
  if (creators!.n) {
    const [change] = await tx<Array<{ id: string }>>`
      insert into c_ai_config_changes (id, actor_id, target, target_id, summary, after, reason, affected_users, created_at)
      values (gen_random_uuid(), null, 'user_plan', null, ${`计费改造上线:现有 ${creators!.n} 位创作者加入「${plan!.name}」`},
        ${jsonText({ planId: plan!.id })}::text::jsonb, '计费改造上线迁移', ${creators!.n}, now())
      returning id`;
    await tx`
      insert into c_ai_user_plans (user_id, plan_id, started_at, note)
      select distinct ur.user_id, ${plan!.id}::uuid, now(), ${`计费改造上线迁移(改动 ${change!.id})`}
      from user_roles ur join roles r on r.id = ur.role_id
      where r.key = 'creator' and not exists (select 1 from c_ai_user_plans p where p.user_id = ur.user_id)`;
  }
  // 3. 旧账补点数(只显示用,不挂额度池、不动余额)
  const rate = control.usd_rate_permille;
  await tx`
    update c_ai_ledger set
      list_mpt = ceil(coalesce(cost_milli, estimated_milli) * 100000.0 / ${rate})::bigint,
      held_mpt = case when estimated_milli is not null then ceil(estimated_milli * 100000.0 / ${rate})::bigint end,
      charged_mpt = case when status = 'settled' and cost_milli is not null then ceil(cost_milli * 100000.0 / ${rate})::bigint
                         when status in ('released', 'undelivered') then 0 end
    where list_mpt is null and pool_id is null and coalesce(cost_milli, estimated_milli) is not null`;
  await tx`delete from c_ai_usage_daily`;
  // 4. 第一版售价
  for (const { m, sale, version } of repriced) {
    await tx`update c_ai_models set sale = ${jsonText(sale)}::text::jsonb, sale_version = ${version}, updated_at = now() where key = ${m.key}`;
    await tx`
      insert into c_ai_prices (id, model_key, version, mode, coefficient_permille, usd_rate_permille, "table", created_at)
      values (gen_random_uuid(), ${m.key}, ${version}, ${m.price_mode},
        ${m.price_mode === "manual" ? null : m.price_coefficient_permille ?? settings.saleCoefficientPermille},
        ${m.price_mode === "manual" ? null : settings.usdRatePermille}, ${jsonText(sale)}::text::jsonb, now())`;
  }
  // 5. 删旧表、旧权限规则
  if (legacy) {
    await tx`drop table c_llm_budgets`;
    await tx`drop table if exists c_budget_control`;
  }
  // 枚举也可能是迁移 0053 删表时因为旧账表还在而留下的(账本那一步已经删了旧账表)
  await tx`drop type if exists llm_budget_period`;
  await tx`drop type if exists llm_budget_scope`;
  await tx`delete from casbin_rule where ptype = 'p' and v0 = 'creator' and v1 = '/api/creator/tasks/quota'`;
  failures.push(...(await verifyPlans(tx)));
  return { counts, failures, notes };
}

/** 迁移后的校验:旧表都删了;每位创作者都有套餐;每个模型都有售价版本 */
export async function verifyPlans(tx: MigrationTx): Promise<string[]> {
  const failures: string[] = [];
  for (const t of ["c_llm_budgets", "c_budget_control"]) if (await tableExists(tx, t)) failures.push(`校验:旧表 ${t} 还在`);
  const [noPlan] = await tx<Array<{ n: number }>>`
    select count(distinct ur.user_id)::int as n from user_roles ur join roles r on r.id = ur.role_id
    where r.key = 'creator' and not exists (select 1 from c_ai_user_plans p where p.user_id = ur.user_id)`;
  if (noPlan!.n) failures.push(`校验:${noPlan!.n} 位创作者没有套餐`);
  const [noSale] = await tx<Array<{ n: number }>>`select count(*)::int as n from c_ai_models where sale_version = ''`;
  if (noSale!.n) failures.push(`校验:${noSale!.n} 个模型没有售价版本`);
  return failures;
}

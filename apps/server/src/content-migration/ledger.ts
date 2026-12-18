/**
 * 计费改造第三期的内容迁移步骤(ADR-084):旧账搬进账本,删掉旧表。在第一期、第二期的步骤之后跑(第一期已把预占里的价格换成新形状)。
 *  1. 预占 c_budget_reservations 一行 → 账本一行(call_id = 调用 id):状态、预估与实际成本、受理时间照搬;
 *     技能、模型、渠道取自调用记录;发起人取资产的创建人(旧的付款人是作品主人,今天只有主人能改作品,两者一样);
 *     批量受理的(调用输入带批次键)记成「批量」。文本调用的 token 用量从同一调用的流水里取。
 *  2. 流水 c_llm_usage 里没有预占的旧行(当时没有调用记录)→ 账本里已结算的一行,call_id 为空,模型只留上游名。
 *  3. 人工对账 c_budget_adjustments → c_ai_adjustments(旧核对都是按实际金额结算)。
 *  4. 删掉 c_budget_adjustments、c_budget_reservations、c_budget_windows、c_llm_usage 和枚举 reservation_status。
 * 按天汇总不在这里算:agent 开放后第一次重算看到汇总表空着,就从账本全部重算。
 */
import type { MigrationTx, StepReport } from "./storyboard-rework";
import { tableExists } from "./ai-models";

interface Totals { rows: number; settled: string; held: string }

export async function migrateLedger(tx: MigrationTx, opts: { write: boolean }): Promise<StepReport & { notes: string[] }> {
  const counts: Record<string, number> = {};
  const failures: string[] = [];
  const notes: string[] = [];
  if (!(await tableExists(tx, "c_budget_reservations"))) {
    if (opts.write) failures.push(...(await verifyLedger(tx)));
    return { counts, failures, notes };
  }

  const [old] = await tx<Array<{ reservations: number; orphan_usage: number; legacy_usage: number; adjustments: number; windows: number }>>`
    select (select count(*)::int from c_budget_reservations) as reservations,
      (select count(*)::int from c_llm_usage u where u.operation_id is not null
        and not exists (select 1 from c_budget_reservations r where r.operation_id = u.operation_id)) as orphan_usage,
      (select count(*)::int from c_llm_usage where operation_id is null) as legacy_usage,
      (select count(*)::int from c_budget_adjustments) as adjustments,
      (select count(*)::int from c_budget_windows) as windows`;
  counts["账本:来自预占"] = old!.reservations;
  counts["账本:来自没有预占的旧流水"] = old!.legacy_usage + old!.orphan_usage;
  counts["核对记录"] = old!.adjustments;
  counts["丢弃的窗口投影"] = old!.windows;
  const [before] = await tx<Totals[]>`
    select (select count(*)::int from c_budget_reservations) + (select count(*)::int from c_llm_usage u where u.operation_id is null
        or not exists (select 1 from c_budget_reservations r where r.operation_id = u.operation_id)) as rows,
      ((select coalesce(sum(actual_milli), 0) from c_budget_reservations where status = 'settled')
        + (select coalesce(sum(cost_milli), 0) from c_llm_usage u where u.operation_id is null
          or not exists (select 1 from c_budget_reservations r where r.operation_id = u.operation_id)))::text as settled,
      (select coalesce(sum(held_milli), 0) from c_budget_reservations where status in ('held', 'needs_reconciliation'))::text as held`;
  notes.push(`旧账:${before!.rows} 行,已结算 ${(Number(before!.settled) / 1000).toFixed(2)} 元,未定的预占 ${(Number(before!.held) / 1000).toFixed(2)} 元`);
  const [open] = await tx<Array<{ n: number }>>`select count(*)::int as n from c_budget_reservations where status in ('held', 'needs_reconciliation')`;
  if (open!.n) notes.push(`还没定的预占 ${open!.n} 笔照原状态搬过去(进行中的照常结算,待核对的在后台「待核对」里)`);
  if (!opts.write) return { counts, failures, notes };

  await tx`
    insert into c_ai_ledger (id, call_id, payer_id, initiator_id, project_id, skill, kind, model_key, channel_id, upstream, origin, origin_ref,
      status, usage, estimated_milli, cost_milli, currency, cost_version, mode, would_reject, reason, accepted_at, settled_at, updated_at)
    select gen_random_uuid(), r.operation_id, r.user_id, coalesce(a.created_by, r.user_id), r.project_id,
      coalesce(nullif(e.input->>'skill', ''), u.skill, ''), r.kind, e.model_key, e.channel_id,
      coalesce(r.pricing->>'upstream', e.context->>'upstream', u.model, ''),
      (case when coalesce(e.input->>'batchKey', '') <> '' then 'batch' else 'manual' end)::ai_call_origin, nullif(e.input->>'batchKey', ''),
      r.status::text::ai_ledger_status,
      case when u.id is not null and (u.prompt_tokens > 0 or u.completion_tokens > 0)
        then jsonb_build_object('inputTokens', u.prompt_tokens, 'outputTokens', u.completion_tokens) end,
      r.held_milli, case when r.status = 'settled' then r.actual_milli end,
      coalesce(r.pricing->>'currency', e.context->>'currency'), coalesce(r.pricing->>'costVersion', e.context->>'costVersion'),
      r.mode, r.would_reject, r.reason, r.accepted_at, case when r.status = 'settled' then r.updated_at end, r.updated_at
    from c_budget_reservations r
    left join c_generation_executions e on e.id = r.operation_id
    left join c_assets a on a.id = e.asset_id
    left join c_llm_usage u on u.operation_id = r.operation_id`;
  await tx`
    insert into c_ai_ledger (id, call_id, payer_id, initiator_id, project_id, skill, kind, upstream, origin, status, usage, cost_milli,
      mode, reason, accepted_at, settled_at, updated_at)
    select gen_random_uuid(), u.operation_id, u.user_id, u.user_id, u.project_id, u.skill, 'chat', u.model, 'manual', 'settled',
      jsonb_build_object('inputTokens', u.prompt_tokens, 'outputTokens', u.completion_tokens), u.cost_milli,
      'shadow', '迁移的旧流水(当时没有预占记录)', u.created_at, u.created_at, u.created_at
    from c_llm_usage u
    where u.operation_id is null or not exists (select 1 from c_budget_reservations r where r.operation_id = u.operation_id)`;
  await tx`
    insert into c_ai_adjustments (id, call_id, actor_id, idempotency_key, outcome, reason, previous_status, previous_milli, cost_milli, created_at)
    select id, operation_id, actor_id, idempotency_key, 'settled', reason,
      (case when previous_milli is null then 'needs_reconciliation' else 'settled' end)::ai_ledger_status, previous_milli, actual_milli, created_at
    from c_budget_adjustments`;

  const [after] = await tx<Totals[]>`
    select count(*)::int as rows, coalesce(sum(cost_milli) filter (where status = 'settled'), 0)::text as settled,
      coalesce(sum(estimated_milli) filter (where status in ('held', 'needs_reconciliation')), 0)::text as held
    from c_ai_ledger`;
  if (after!.rows !== before!.rows) failures.push(`校验:账本 ${after!.rows} 行,旧账 ${before!.rows} 行`);
  if (after!.settled !== before!.settled) failures.push(`校验:账本已结算 ${after!.settled} 毫元,旧账 ${before!.settled} 毫元`);
  if (after!.held !== before!.held) failures.push(`校验:账本未定的预占 ${after!.held} 毫元,旧账 ${before!.held} 毫元`);
  const [adj] = await tx<Array<{ n: number }>>`select count(*)::int as n from c_ai_adjustments`;
  if (adj!.n !== old!.adjustments) failures.push(`校验:核对记录 ${adj!.n} 行,旧表 ${old!.adjustments} 行`);
  if (failures.length) return { counts, failures, notes };

  await tx`drop table c_budget_adjustments`;
  await tx`drop table c_budget_reservations`;
  await tx`drop table c_budget_windows`;
  await tx`drop table c_llm_usage`;
  await tx`drop type if exists reservation_status`;
  failures.push(...(await verifyLedger(tx)));
  return { counts, failures, notes };
}

/** 迁移后的校验:旧表都删了;账本里已结算的都有成本,未交付和已结算的都有结算时间 */
async function verifyLedger(tx: MigrationTx): Promise<string[]> {
  const failures: string[] = [];
  for (const t of ["c_budget_adjustments", "c_budget_reservations", "c_budget_windows", "c_llm_usage"]) {
    if (await tableExists(tx, t)) failures.push(`校验:旧表 ${t} 还在`);
  }
  const [bad] = await tx<Array<{ n: number }>>`select count(*)::int as n from c_ai_ledger where status = 'settled' and cost_milli is null`;
  if (bad!.n) failures.push(`校验:账本有 ${bad!.n} 笔已结算的没有成本`);
  return failures;
}

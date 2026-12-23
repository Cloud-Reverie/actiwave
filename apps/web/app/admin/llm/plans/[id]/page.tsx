"use client";

/**
 * 管理端 · 套餐详情(ADR-085):额度配置(每个额度池的额度计划、周期、折扣)、套餐信息、人员、改动记录。
 * 额度池的修改、添加和移除先标记为待保存;点「保存修改」时统一预览受影响的人和余额(增加补发差额、减少扣减差额最低到 0、
 * 新增的本期就发、移除的保留到本期结束),填原因后一起生效,记一条改动。
 */
import { PERIOD_LABEL, PERIOD_UNIT, type FeatureKey, type PlanDetail, type PlanPoolInput, type PlanPreview, type PoolPeriod, type PoolType } from "@actiwave/api";
import { useAdminArchivePlan, useAdminCreatePlan, useAdminPlan, useAdminPoolTypes, useAdminSavePlan } from "@actiwave/api/react";
import { api } from "@actiwave/api/client";
import { skillLabel } from "@actiwave/api";
import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { useEffect, useMemo, useState } from "react";
import { Modal } from "@/components/modal";
import { Select } from "@/components/select";
import { SideSheet } from "@/components/side-sheet";
import { discount, parseDiscount, parsePoints, points, pointsInput, stamp, yuan } from "@/lib/usage-format";
import { ChangePlanDialog } from "../change-plan";
import { ChangeLog, fullCostMilli, ReasonField, reasonOk, useRunner } from "../shared";
import { Tabs } from "@/components/tabs";

type Draft = { name: string; note: string; discount: string; pools: PlanPoolInput[]; features: FeatureKey[] };
const draftOf = (p: PlanDetail): Draft => ({
  name: p.name,
  note: p.note,
  discount: (p.discountPermille / 1000).toFixed(2),
  features: p.features as FeatureKey[],
  pools: p.pools.map((x) => ({ poolTypeId: x.poolTypeId, pointsMpt: x.pointsMpt, period: x.period, discountPermille: x.discountPermille })),
});
const samePool = (a: PlanPoolInput, b: PlanPoolInput) => a.pointsMpt === b.pointsMpt && a.period === b.period && a.discountPermille === b.discountPermille;

export default function AdminPlanDetailPage() {
  const { id } = useParams<{ id: string }>();
  const [q, setQ] = useState("");
  const [page, setPage] = useState(1);
  const plan = useAdminPlan(id, { q: q.trim() || undefined, page, pageSize: 20 });
  const data = plan.data;
  if (!data) {
    return (
      <div className="list-view">
        <div className="list-heading">
          <p className="row-sub">{plan.error instanceof Error ? plan.error.message : "加载中…"}</p>
        </div>
      </div>
    );
  }
  return <PlanEditor key={`${data.id}:${data.changes[0]?.id ?? ""}`} plan={data} q={q} setQ={setQ} page={page} setPage={setPage} />;
}

function PlanEditor({ plan, q, setQ, page, setPage }: { plan: PlanDetail; q: string; setQ: (v: string) => void; page: number; setPage: (n: number) => void }) {
  const router = useRouter();
  const types = useAdminPoolTypes();
  const archive = useAdminArchivePlan();
  const copy = useAdminCreatePlan();
  const head = useRunner();
  const [draft, setDraft] = useState<Draft>(() => draftOf(plan));
  const [editing, setEditing] = useState<{ poolTypeId: string; added: boolean } | null>(null);
  const [saving, setSaving] = useState(false);
  const [changing, setChanging] = useState<{ ids: string[]; who: string } | null>(null);
  const original = useMemo(() => draftOf(plan), [plan]);
  const discountPermille = parseDiscount(draft.discount);
  const rates = { usdRatePermille: plan.usdRatePermille, saleCoefficientPermille: plan.saleCoefficientPermille };
  const typeOf = (id: string) => types.data?.items.find((t) => t.id === id);
  const removed = original.pools.filter((o) => !draft.pools.some((p) => p.poolTypeId === o.poolTypeId));
  const dirty =
    draft.name.trim() !== original.name ||
    draft.note.trim() !== original.note ||
    discountPermille !== plan.discountPermille ||
    [...draft.features].sort().join() !== [...original.features].sort().join() ||
    removed.length > 0 ||
    draft.pools.length !== original.pools.length ||
    draft.pools.some((p, i) => {
      const o = original.pools.find((x) => x.poolTypeId === p.poolTypeId);
      return !o || !samePool(o, p) || original.pools[i]?.poolTypeId !== p.poolTypeId;
    });
  const addable = (types.data?.items ?? []).filter((t) => t.kind === "normal" && !t.archivedAt && !draft.pools.some((p) => p.poolTypeId === t.id));
  const setPool = (next: PlanPoolInput) =>
    setDraft((d) => ({ ...d, pools: d.pools.some((p) => p.poolTypeId === next.poolTypeId) ? d.pools.map((p) => (p.poolTypeId === next.poolTypeId ? next : p)) : [...d.pools, next] }));
  const live = (poolTypeId: string) => plan.pools.find((p) => p.poolTypeId === poolTypeId);
  const members = plan.members;

  return (
    <div className="list-view">
      <div className="list-heading">
        <p className="row-sub">
          <Link href="/admin/llm/plans">套餐与额度池</Link> / 套餐
        </p>
        <div className="admin-bar">
          <h1>
            {plan.name}
            {plan.archivedAt && <span className="ai-chip"> 已归档</span>}
          </h1>
          <div className="admin-toolbar">
            <button
              type="button"
              className="graph-btn"
              disabled={head.busy}
              onClick={() =>
                head.run(async () => {
                  const { id } = await copy.mutateAsync({ ...original, features: [], name: `${plan.name} 副本`.slice(0, 40), discountPermille: plan.discountPermille, reason: `复制套餐「${plan.name}」` });
                  router.push(`/admin/llm/plans/${id}`);
                })
              }
            >
              复制
            </button>
            <button
              type="button"
              className="graph-btn"
              disabled={head.busy || (!plan.archivedAt && (plan.isNewUserDefault || members > 0))}
              title={plan.isNewUserDefault ? "新用户默认套餐不能归档" : members > 0 ? "还有人在这个套餐里，先为他们更换套餐" : undefined}
              onClick={() => head.run(() => archive.mutateAsync({ id: plan.id, restore: !!plan.archivedAt }))}
            >
              {plan.archivedAt ? "恢复" : "归档"}
            </button>
            <button type="button" className="graph-btn primary" disabled={!dirty || discountPermille === null || !draft.name.trim()} onClick={() => setSaving(true)}>
              保存修改
            </button>
          </div>
        </div>
        <p className="admin-page-hint">
          {members} 人{plan.note ? ` · ${plan.note}` : ""}
        </p>
        {head.error && <p className="form-error">{head.error}</p>}
      </div>
      <div className="usage-page">
        <section className="usage-card">
          <h2>
            额度配置 <span className="usage-card-sub">每人每期发放一份</span>
            <span className="usage-section-link">
              <Select
                value=""
                onChange={(v) => setEditing({ poolTypeId: v, added: true })}
                placeholder={addable.length ? "添加额度池" : "没有可添加的额度池"}
                disabled={!addable.length}
                ariaLabel="添加额度池"
                options={addable.map((t) => ({ value: t.id, label: t.name }))}
              />
            </span>
          </h2>
          <table className="admin-table usage-table">
            <thead>
              <tr>
                <th>额度池</th>
                <th>额度计划</th>
                <th>成本（额度用满时）</th>
                <th>今日使用量</th>
                <th>今日成本</th>
                <th>额度池折扣</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {draft.pools.map((p) => {
                const o = original.pools.find((x) => x.poolTypeId === p.poolTypeId);
                const l = live(p.poolTypeId);
                const each = fullCostMilli(p.pointsMpt, [p.discountPermille, discountPermille ?? plan.discountPermille], rates);
                return (
                  <tr key={p.poolTypeId}>
                    <td>
                      <b>{typeOf(p.poolTypeId)?.name ?? l?.name ?? "额度池"}</b>
                    </td>
                    <td>
                      <span className="ai-cell-two">
                        <span>
                          <b>{points(p.pointsMpt, false)}</b> 点 / {PERIOD_UNIT[p.period]}
                          {!o ? <span className="ai-chip creator ai-inline">新增</span> : !samePool(o, p) ? <span className="ai-chip warn ai-inline">待保存</span> : null}
                        </span>
                        {o && !samePool(o, p) && <span className="row-sub">原为 {points(o.pointsMpt)} / {PERIOD_UNIT[o.period]}</span>}
                      </span>
                    </td>
                    <td>
                      <span className="ai-cell-two">
                        <span>
                          每人 {yuan(each)}
                          {p.period !== "daily" ? ` / ${PERIOD_UNIT[p.period]}` : ""}
                        </span>
                        {members > 0 && <span className="row-sub">{members} 人 {yuan(each * members)}</span>}
                      </span>
                    </td>
                    <td>
                      {l ? (
                        <span className="ai-cell-two">
                          <span>{points(l.todayMpt)}</span>
                          {members > 0 && <span className="row-sub">人均 {points(Math.round(l.todayMpt / members))}</span>}
                        </span>
                      ) : (
                        "—"
                      )}
                    </td>
                    <td>
                      {l ? (
                        <span className="ai-cell-two">
                          <span>{yuan(l.todayCostMilli)}</span>
                          {members > 0 && <span className="row-sub">人均 {yuan(Math.round(l.todayCostMilli / members))}</span>}
                        </span>
                      ) : (
                        "—"
                      )}
                    </td>
                    <td>{discount(p.discountPermille)}</td>
                    <td className="nowrap">
                      <button type="button" className="graph-btn ghost" onClick={() => setEditing({ poolTypeId: p.poolTypeId, added: !o })}>
                        修改
                      </button>
                      <button type="button" className="graph-btn ghost" onClick={() => setDraft((d) => ({ ...d, pools: d.pools.filter((x) => x.poolTypeId !== p.poolTypeId) }))}>
                        移除
                      </button>
                    </td>
                  </tr>
                );
              })}
              {removed.map((p) => (
                <tr key={p.poolTypeId} className="ai-dim">
                  <td>
                    <b>{typeOf(p.poolTypeId)?.name ?? live(p.poolTypeId)?.name}</b>
                  </td>
                  <td colSpan={5}>
                    <span className="ai-chip warn">待移除</span> 本期已发放的额度保留至到期，下期起不再发放
                  </td>
                  <td>
                    <button type="button" className="graph-btn ghost" onClick={() => setDraft((d) => ({ ...d, pools: [...d.pools, p] }))}>
                      撤销
                    </button>
                  </td>
                </tr>
              ))}
              {!draft.pools.length && !removed.length && (
                <tr>
                  <td colSpan={7} className="row-sub">
                    还没有额度池：从右上角「添加额度池」开始。
                  </td>
                </tr>
              )}
            </tbody>
          </table>
          <p className="row-sub">
            此处仅供查看。额度计划、周期和折扣请点击「修改」调整；修改、添加和移除的额度池先标记为待保存，点击「保存修改」时统一预览受影响的用户和余额后确认。适用技能在「额度池」页配置。
          </p>
        </section>

        <div className="plan-detail-grid">
          <section className="usage-card">
            <h2>套餐信息</h2>
            <div className="ai-field-row">
              <label className="ai-field">
                <span className="ai-field-label">名称</span>
                <input value={draft.name} maxLength={40} onChange={(e) => setDraft((d) => ({ ...d, name: e.target.value }))} />
              </label>
              <label className="ai-field">
                <span className="ai-field-label">套餐折扣</span>
                <input value={draft.discount} inputMode="decimal" onChange={(e) => setDraft((d) => ({ ...d, discount: e.target.value }))} />
                <span className="ai-field-hint">{discountPermille === null ? "请填写 0 到 1 之间的数" : "与模型、额度池折扣相乘"}</span>
              </label>
            </div>
            <label className="ai-field">
              <span className="ai-field-label">备注（仅后台可见）</span>
              <input value={draft.note} maxLength={200} onChange={(e) => setDraft((d) => ({ ...d, note: e.target.value }))} />
            </label>
            <p className="plan-info-row">
              <span className="row-sub">新用户默认套餐</span>
              <span className={`ai-chip${plan.isNewUserDefault ? " creator" : ""}`}>{plan.isNewUserDefault ? "是" : "否"}</span>
              <Link href="/admin/llm/plans/new-user" className="usage-section-link">
                在「新用户配置」中更改 →
              </Link>
            </p>
          </section>

          <section className="usage-card" id="features">
            <h2>功能权限</h2>
            {plan.featureCatalog.map((f) => {
              const on = draft.features.includes(f.key as FeatureKey);
              const changed = on !== original.features.includes(f.key as FeatureKey);
              return (
                <div className="ai-switch-row" key={f.key}>
                  <span className="ai-cell-two">
                    <b>
                      {f.label}
                      {changed && <span className="ai-chip"> 待保存</span>}
                    </b>
                    <span className="row-sub">{f.description}</span>
                  </span>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={on}
                    aria-label={f.label}
                    className="ai-switch"
                    onClick={() => setDraft((d) => ({ ...d, features: on ? d.features.filter((k) => k !== f.key) : [...d.features, f.key as FeatureKey] }))}
                  >
                    <span />
                  </button>
                </div>
              );
            })}
            <p className="row-sub">只有这个套餐里的用户能使用开启的功能；新功能和新套餐默认不开启。开关改动在点击「保存修改」后生效。</p>
          </section>

          <section className="usage-card" id="members">
            <h2>
              人员 <span className="usage-card-sub">{plan.memberPage.total} 人</span>
              <span className="usage-section-link plan-member-tools">
                <input
                  className="usage-search"
                  value={q}
                  placeholder="搜索用户名"
                  aria-label="搜索用户名"
                  onChange={(e) => {
                    setQ(e.target.value);
                    setPage(1);
                  }}
                />
                <button
                  type="button"
                  className="graph-btn"
                  disabled={!plan.memberPage.items.length}
                  onClick={() => setChanging({ ids: plan.memberPage.items.map((m) => m.user.id), who: `本页 ${plan.memberPage.items.length} 人` })}
                >
                  批量更换套餐
                </button>
              </span>
            </h2>
            {plan.memberPage.items.length ? (
              <table className="admin-table usage-table compact">
                <thead>
                  <tr>
                    <th>用户</th>
                    <th>加入时间</th>
                    <th>今日使用量</th>
                    <th>今日成本</th>
                    <th />
                  </tr>
                </thead>
                <tbody>
                  {plan.memberPage.items.map((m) => (
                    <tr key={m.user.id}>
                      <td>
                        <span className="ai-cell-two">
                          <Link href={`/admin/users/${m.user.id}?tab=credits`}>{m.user.nickname || m.user.username}</Link>
                          <span className="row-sub">@{m.user.username}</span>
                        </span>
                      </td>
                      <td className="nowrap">{stamp(m.joinedAt)}</td>
                      <td>
                        <span className="ai-cell-lines">
                          {m.today.length ? m.today.map((t) => <span key={t.poolTypeId}>{`${t.name} ${points(t.usedMpt)}`}</span>) : <span className="row-sub">没有使用</span>}
                        </span>
                      </td>
                      <td>{yuan(m.todayCostMilli)}</td>
                      <td>
                        <button type="button" className="graph-btn ghost" onClick={() => setChanging({ ids: [m.user.id], who: m.user.nickname || m.user.username })}>
                          更换套餐
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            ) : (
              <p className="row-sub">{q ? "没有匹配的用户" : "还没有人在这个套餐里"}</p>
            )}
            {plan.memberPage.total > plan.memberPage.pageSize && (
              <p className="plan-pager">
                <button type="button" className="graph-btn" disabled={page <= 1} onClick={() => setPage(page - 1)}>
                  上一页
                </button>
                <span className="row-sub">
                  第 {page} / {Math.ceil(plan.memberPage.total / plan.memberPage.pageSize)} 页
                </span>
                <button type="button" className="graph-btn" disabled={page * plan.memberPage.pageSize >= plan.memberPage.total} onClick={() => setPage(page + 1)}>
                  下一页
                </button>
              </p>
            )}
          </section>
        </div>

        <section className="usage-card">
          <h2>
            改动记录 <span className="usage-card-sub">只追加，不可修改</span>
          </h2>
          <ChangeLog changes={plan.changes} />
        </section>
      </div>

      {editing && (
        <PoolSheet
          plan={plan}
          type={typeOf(editing.poolTypeId)}
          entry={draft.pools.find((p) => p.poolTypeId === editing.poolTypeId) ?? { poolTypeId: editing.poolTypeId, pointsMpt: 0, period: "daily", discountPermille: 1000 }}
          planDiscount={discountPermille ?? plan.discountPermille}
          pickOrders={types.data?.pickOrders}
          onClose={() => setEditing(null)}
          onDone={(entry) => {
            setPool(entry);
            setEditing(null);
          }}
        />
      )}
      {saving && discountPermille !== null && (
        <SaveDialog
          plan={plan}
          input={{ name: draft.name.trim(), note: draft.note.trim(), discountPermille, pools: draft.pools, features: draft.features }}
          onClose={() => setSaving(false)}
        />
      )}
      {changing && <ChangePlanDialog userIds={changing.ids} who={changing.who} currentPlanId={plan.id} onClose={() => setChanging(null)} />}
    </div>
  );
}

const PERIODS: PoolPeriod[] = ["daily", "weekly", "monthly"];

/** 套餐中的一个额度池:额度计划、周期、折扣(确定后回到详情、标记为待保存) */
function PoolSheet({
  plan,
  type,
  entry,
  planDiscount,
  pickOrders,
  onClose,
  onDone,
}: {
  plan: PlanDetail;
  type: PoolType | undefined;
  entry: PlanPoolInput;
  planDiscount: number;
  pickOrders: { manual: string[]; assistant: string[] } | undefined;
  onClose: () => void;
  onDone: (entry: PlanPoolInput) => void;
}) {
  const [pts, setPts] = useState(entry.pointsMpt ? pointsInput(entry.pointsMpt) : "");
  const [period, setPeriod] = useState<PoolPeriod>(entry.period);
  const [disc, setDisc] = useState((entry.discountPermille / 1000).toFixed(2));
  const mpt = parsePoints(pts);
  const permille = parseDiscount(disc);
  const live = plan.pools.find((p) => p.poolTypeId === entry.poolTypeId);
  const each = mpt !== null && permille !== null ? fullCostMilli(mpt, [permille, planDiscount], plan) : null;
  const rank = (list: string[] | undefined) => {
    const i = list?.indexOf(entry.poolTypeId) ?? -1;
    return i < 0 ? "不可使用" : `第 ${i + 1} 个`;
  };
  const name = type?.name ?? live?.name ?? "额度池";
  return (
    <SideSheet open title={`${plan.name} · ${name}`} onClose={onClose} width={560}>
      <p className="graph-panel-hint">
        套餐「{plan.name}」中的{name} · {plan.members} 人每期各发放一份
      </p>
      <label className="ai-field">
        <span className="ai-field-label">额度计划（点 / 期）</span>
        <input value={pts} inputMode="decimal" onChange={(e) => setPts(e.target.value)} />
        <span className="ai-field-hint">
          每人每期发放的点数。点击「确定」后返回套餐详情并标记为待保存；在详情页点击「保存修改」时统一预览受影响的余额：增加时补发差额，减少时扣减差额，最低为 0。
        </span>
      </label>
      <div className="ai-field">
        <span className="ai-field-label">周期</span>
        <Tabs className="ai-seg" label="周期" value={period} onChange={setPeriod} items={PERIODS.map((p) => ({ value: p, label: PERIOD_LABEL[p] }))} />
        <span className="ai-field-hint">每期自 UTC 零点（美东时间晚 7 点）开始；按周自周一开始，按月自 1 日开始。修改后，本期已发放的额度按原周期到期，之后按新周期发放。</span>
      </div>
      <label className="ai-field">
        <span className="ai-field-label">折扣</span>
        <input value={disc} inputMode="decimal" onChange={(e) => setDisc(e.target.value)} />
        <span className="ai-field-hint">仅作用于本套餐中的该额度池；与模型、套餐折扣相乘，对之后的调用生效。</span>
      </label>
      <p className="plan-cost">
        成本（额度用满时）<b>{each === null ? "—" : `每人 ${yuan(each)}`}</b>
        {each !== null && plan.members > 0 && (
          <span className="row-sub">
            · {plan.members} 人每{PERIOD_UNIT[period]} {yuan(each * plan.members)}
          </span>
        )}
      </p>
      <div className="usage-card">
        <h2>
          适用范围 <span className="usage-card-sub">额度池「{name}」的通用设置</span>
        </h2>
        <p className="plan-info-row">
          <span className="row-sub">适用技能</span>
          <span>{type ? (type.kind === "compensation" ? "全部技能" : type.skills.map(skillLabel).join("、")) : "—"}</span>
        </p>
        <p className="plan-info-row">
          <span className="row-sub">限定模型</span>
          <span>{type?.models ? type.models.join("、") : "不限（随技能配置）"}</span>
        </p>
        <p className="plan-info-row">
          <span className="row-sub">挑池顺序</span>
          <span>
            手动发起{rank(pickOrders?.manual)}，小秘书发起{rank(pickOrders?.assistant)}
          </span>
        </p>
        <p className="row-sub">
          以上设置对所有包含{name}的套餐通用，此处仅供查看。<Link href="/admin/llm/plans/pools">前往额度池页修改 →</Link>
        </p>
      </div>
      {live && (
        <p className="row-sub">
          今日使用量 {points(live.todayMpt)} · 今日成本 {yuan(live.todayCostMilli)} · 本期已发放 {live.issued} 份
        </p>
      )}
      <div className="graph-panel-actions">
        <button type="button" className="graph-btn" onClick={onClose}>
          取消
        </button>
        <button
          type="button"
          className="graph-btn primary"
          disabled={mpt === null || permille === null}
          onClick={() => onDone({ poolTypeId: entry.poolTypeId, pointsMpt: mpt!, period, discountPermille: permille! })}
        >
          确定
        </button>
      </div>
    </SideSheet>
  );
}

const CHANGE_TEXT: Record<PlanPreview["rows"][number]["change"], string> = {
  add: "新增额度池",
  increase: "增加点数",
  decrease: "减少点数",
  remove: "移除额度池",
  period: "修改周期",
  discount: "修改折扣",
  none: "不变",
};

/** 「按天 715 ×1.00」:预览表里改前、改后各写一段 */
const poolText = (p: NonNullable<PlanPreview["rows"][number]["before"]>) => `${PERIOD_LABEL[p.period]} ${points(p.pointsMpt, false)} ${discount(p.discountPermille)}`;

/** 保存前的统一预览:每个额度池怎么变、本期已发的每人怎么动、成本怎么变;填原因后确认 */
function SaveDialog({ plan, input, onClose }: { plan: PlanDetail; input: { name: string; note: string; discountPermille: number; pools: PlanPoolInput[]; features: FeatureKey[] }; onClose: () => void }) {
  const save = useAdminSavePlan();
  const { busy, error, run } = useRunner(onClose);
  const [reason, setReason] = useState("");
  const [preview, setPreview] = useState<PlanPreview | null>(null);
  const [previewError, setPreviewError] = useState<string | null>(null);
  // 打开时预览一次(对话框开着时草稿不会变)
  const [request] = useState(() => ({ id: plan.id, input }));
  useEffect(() => {
    let live = true;
    api.adminPreviewPlan(request.id, request.input).then(
      (p) => live && setPreview(p),
      (e: unknown) => live && setPreviewError(e instanceof Error ? e.message : "预览失败"),
    );
    return () => {
      live = false;
    };
  }, [request]);
  const rows = preview?.rows.filter((r) => r.change !== "none") ?? [];
  const period = (r: PlanPreview["rows"][number]) => (r.after ? `每${PERIOD_UNIT[r.after.period]} ${points(r.after.pointsMpt)}` : "不再发放");
  return (
    <Modal title="确认保存修改" onClose={onClose} width={780}>
      <p className="graph-panel-hint">套餐「{plan.name}」· 本页对额度池的增加、减少、新增和移除，保存时在此统一确认</p>
      {previewError && <p className="form-error">{previewError}</p>}
      {!preview && !previewError && <p className="row-sub">正在计算…</p>}
      {preview && (
        <>
          <p className="plan-summary">
            <b>{preview.members} 人</b>
            <span className="row-sub"> · {rows.length} 个额度池有变更 · 本期合计 </span>
            <b>
              {preview.totalMpt > 0 ? "+" : ""}
              {points(preview.totalMpt)}
            </b>{" "}
            <span className="ai-chip creator">同时生效</span>
          </p>
          {rows.length > 0 && (
            <div className="plan-diff">
              <table className="admin-table usage-table compact">
                <thead>
                  <tr>
                    <th>额度池</th>
                    <th>变更</th>
                    <th>本期已发放</th>
                    <th>下一期起</th>
                    <th>成本（额度用满时）</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((r) => (
                    <tr key={r.poolTypeId}>
                      <td data-label="额度池">
                        <b>{r.name}</b>
                      </td>
                      <td data-label="变更">
                        <span className="ai-cell-two">
                          <span>{CHANGE_TEXT[r.change]}</span>
                          <span className="row-sub">
                            {r.before && r.after ? (
                              <>
                                <span className="nowrap">{poolText(r.before)}</span> <span className="nowrap">→ {poolText(r.after)}</span>
                              </>
                            ) : r.after ? (
                              `每${PERIOD_UNIT[r.after.period]} ${points(r.after.pointsMpt)}`
                            ) : null}
                          </span>
                        </span>
                      </td>
                      <td data-label="本期已发放">
                        <span className="ai-cell-two">
                          <span>
                            {r.change === "add"
                              ? `每人立即发放 ${points(r.perUserMpt)}`
                              : r.change === "remove"
                                ? "保留至到期"
                                : r.perUserMpt > 0
                                  ? `每人 +${points(r.perUserMpt)}`
                                  : r.perUserMpt < 0
                                    ? `每人 ${points(r.perUserMpt)}，最低为 0`
                                    : "余额不变"}
                          </span>
                          <span className="row-sub">
                            {r.issued} 份 · 共 {r.totalMpt > 0 ? "+" : ""}
                            {points(r.totalMpt)}
                          </span>
                        </span>
                      </td>
                      <td data-label="下一期起">{period(r)}</td>
                      <td data-label="成本（额度用满时）">
                        <span className="ai-cell-two">
                          <span>
                            <span className="nowrap">{yuan(r.costBeforeMilli)}</span> <span className="nowrap">→ {yuan(r.costAfterMilli)}</span>
                          </span>
                          <span className="row-sub">
                            {r.costAfterMilli >= r.costBeforeMilli ? "+" : "−"}
                            {yuan(Math.abs(r.costAfterMilli - r.costBeforeMilli))}
                          </span>
                        </span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          {preview.other.length > 0 && <p className="row-sub">其他：{preview.other.join("；")}</p>}
          {preview.features.map((f) => (
            <p key={f.key} className={f.change === "off" && f.connected > 0 ? "form-error" : "row-sub"}>
              {f.change === "on" ? "开启" : "关闭"}功能「{f.label}」
              {f.change === "off" && <>：{f.offEffect}{f.connected > 0 ? `本次将断开 ${f.connected} 台电脑。` : "目前没有已连接的电脑。"}</>}
            </p>
          ))}
          <dl className="plan-rules">
            <dt>增加点数</dt>
            <dd>本期已发放的额度为每人补发差额；本期尚未领取的用户，首次使用时按新点数领取。</dd>
            <dt>减少点数</dt>
            <dd>本期已发放的额度为每人扣减差额，最低为 0，不会扣为负数。</dd>
            <dt>新增额度池</dt>
            <dd>本期立即发放，每人一份。</dd>
            <dt>移除额度池</dt>
            <dd>本期已发放的额度保留至到期，下期起不再发放；如需立即停止，请先将点数减至 0。</dd>
            <dt>其他</dt>
            <dd>名称、备注和套餐折扣不影响余额，随本次一并保存，对之后的调用生效。</dd>
          </dl>
        </>
      )}
      <ReasonField value={reason} onChange={setReason} />
      <p className="usage-note">
        本次保存的所有变更同时生效，并记录一条改动记录。每个受影响的额度池在点数变动中记录一行「平台调整」，创作者可在用量明细中查看。变更仅影响之后受理的调用，进行中的调用不受影响。成本按额度全部用完估算：点数 × ¥0.07 ÷ 折扣 ÷ 售价系数。
      </p>
      {error && <p className="form-error">{error}</p>}
      <div className="graph-panel-actions">
        <button type="button" className="graph-btn" onClick={onClose}>
          取消
        </button>
        <button type="button" className="graph-btn primary" disabled={busy || !preview || !reasonOk(reason)} onClick={() => run(() => save.mutateAsync({ id: plan.id, input: { ...input, reason: reason.trim() } }))}>
          {busy ? "保存中…" : "确认变更"}
        </button>
      </div>
    </Modal>
  );
}

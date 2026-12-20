"use client";

/**
 * 管理端 · 套餐与额度池 · 额度池(ADR-085):每种额度池能用于哪些技能、是否限定模型、哪些套餐发它;
 * 两个发起方各一张挑池顺序(拖动调整;常驻补偿池固定在最后);新建、编辑、归档和恢复。
 */
import { SKILL_CATALOG, SKILL_CATEGORIES, SKILL_CATEGORY_LABEL, skillLabel, INITIATOR_LABEL, PERIOD_UNIT, type Initiator, type PoolType } from "@actiwave/api";
import { useAdminAiModels, useAdminArchivePoolType, useAdminPoolTypes, useAdminSavePoolType, useAdminSetPickOrder } from "@actiwave/api/react";
import { useState } from "react";
import { Select } from "@/components/select";
import { SideSheet } from "@/components/side-sheet";
import { discount, points } from "@/lib/usage-format";
import { PlansPage, useRunner } from "../shared";
import { Tabs } from "@/components/tabs";

export default function AdminPoolTypesPage() {
  const types = useAdminPoolTypes();
  const [editing, setEditing] = useState<PoolType | "new" | null>(null);
  const [showArchived, setShowArchived] = useState(false);
  const data = types.data;
  const items = (data?.items ?? []).filter((t) => showArchived || !t.archivedAt);
  return (
    <PlansPage
      active="pools"
      loading={types.isLoading}
      error={types.error}
      ready={!!data}
      toolbar={
        <button type="button" className="graph-btn primary" onClick={() => setEditing("new")}>
          新建额度池
        </button>
      }
    >
      {data && <PickOrders types={data.items} orders={data.pickOrders} />}
      <section className="usage-section">
        <h2>
          额度池
          <label className="usage-section-link plan-check">
            <input type="checkbox" checked={showArchived} onChange={(e) => setShowArchived(e.target.checked)} /> 显示已归档
          </label>
        </h2>
        <table className="admin-table usage-table">
          <thead>
            <tr>
              <th>额度池</th>
              <th>适用技能</th>
              <th>限定模型</th>
              <th>发放方式（每期 · 折扣）</th>
              <th>状态</th>
            </tr>
          </thead>
          <tbody>
            {items.map((t) => (
              <tr key={t.id} className={t.kind === "compensation" ? undefined : "row-clickable"} onClick={() => t.kind !== "compensation" && setEditing(t)}>
                <td>
                  <b>{t.name}</b>
                </td>
                <td>
                  <SkillSummary type={t} />
                </td>
                <td>{t.models ? t.models.join("、") : "不限"}</td>
                <td>
                  <span className="ai-cell-lines">
                    {t.kind === "compensation" ? (
                      <>
                        <span>每人一个（系统）</span>
                        <span className="row-sub">长期有效 · ×1.00</span>
                      </>
                    ) : (
                      <>
                        {t.plans.map((p) => (
                          <span key={p.id}>
                            {p.name} {points(p.pointsMpt)} / {PERIOD_UNIT[p.period]} · {discount(p.discountPermille)}
                          </span>
                        ))}
                        {t.standalonePools > 0 && <span>独立发放 · {t.standalonePools} 份未到期</span>}
                        {!t.plans.length && !t.standalonePools && <span className="row-sub">未发放</span>}
                      </>
                    )}
                  </span>
                </td>
                <td>
                  {t.kind === "compensation" ? (
                    <span className="ai-cell-two">
                      <span className="ai-status off">系统</span>
                      <span className="row-sub">不可修改或删除</span>
                    </span>
                  ) : t.archivedAt ? (
                    <span className="ai-status off">已归档</span>
                  ) : t.activePools > 0 || t.plans.length ? (
                    <span className="ai-status ok">在用</span>
                  ) : (
                    <span className="ai-status off">未使用</span>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>
      {editing && <PoolTypeSheet type={editing === "new" ? null : editing} onClose={() => setEditing(null)} />}
    </PlansPage>
  );
}

function SkillSummary({ type }: { type: PoolType }) {
  if (type.kind === "compensation") {
    return (
      <span className="ai-cell-two">
        <span>全部技能</span>
        <span className="row-sub">自动选择时排在最后</span>
      </span>
    );
  }
  const by = SKILL_CATEGORIES.map((c) => ({ c, n: SKILL_CATALOG.filter((s) => s.category === c && type.skills.includes(s.key)).length })).filter((x) => x.n);
  return (
    <span className="ai-cell-two">
      <span>{by.map((x) => `${SKILL_CATEGORY_LABEL[x.c]} ${x.n} 个`).join("、") || "没有技能"}</span>
      {type.skills.length <= 3 && <span className="row-sub">{type.skills.map(skillLabel).join("、")}</span>}
    </span>
  );
}

function GripIcon() {
  return (
    <svg width="12" height="14" viewBox="0 0 12 14" aria-hidden>
      {[3, 7, 11].flatMap((y) => [3, 9].map((x) => <circle key={`${x}-${y}`} cx={x} cy={y} r="1.3" fill="currentColor" />))}
    </svg>
  );
}

/** 两个发起方的挑池顺序:拖动或方向键调整,改完保存 */
function PickOrders({ types, orders }: { types: PoolType[]; orders: Record<Initiator, string[]> }) {
  return (
    <section className="usage-card">
      <h2>
        挑池顺序 <span className="usage-card-sub">按发起方分别配置；未列入的额度池，该发起方不可使用。新建的额度池默认加在两张列表的常驻补偿池之前</span>
      </h2>
      {(["manual", "assistant"] as const).map((initiator) => (
        <OrderRow key={`${initiator}:${orders[initiator].join(",")}`} initiator={initiator} types={types} saved={orders[initiator]} />
      ))}
      <p className="row-sub">
        实际使用：在本行列出、且包含该技能的额度池中，按顺序选用第一个余额足够的；同类额度池有多个时，优先使用最早到期的。创作者手动指定额度池时，只能从对应发起方的列表中选择。
      </p>
    </section>
  );
}

function OrderRow({ initiator, types, saved }: { initiator: Initiator; types: PoolType[]; saved: string[] }) {
  const setOrder = useAdminSetPickOrder();
  const { busy, error, run } = useRunner();
  const [list, setList] = useState(saved);
  const [dragging, setDragging] = useState<number | null>(null);
  const name = (id: string) => types.find((t) => t.id === id)?.name ?? "额度池";
  const candidates = types.filter((t) => t.kind === "normal" && !t.archivedAt && !list.includes(t.id));
  const move = (from: number, to: number) => {
    if (to < 0 || to >= list.length || from === to) return;
    const next = [...list];
    const [x] = next.splice(from, 1);
    next.splice(to, 0, x!);
    setList(next);
  };
  const dirty = list.join(",") !== saved.join(",");
  return (
    <div className="plan-order">
      <span className="plan-order-who">{INITIATOR_LABEL[initiator]}</span>
      <ol className="plan-order-list">
        {list.map((id, i) => (
          <li
            key={id}
            className={`plan-order-chip${dragging === i ? " dragging" : ""}`}
            onDragOver={(e) => e.preventDefault()}
            onDrop={() => {
              if (dragging !== null) move(dragging, i);
              setDragging(null);
            }}
          >
            <button
              type="button"
              className="ai-order-grip"
              draggable
              aria-label={`调整「${name(id)}」的顺序：拖动，或用左右方向键移动`}
              onDragStart={(e) => {
                e.dataTransfer.effectAllowed = "move";
                setDragging(i);
              }}
              onDragEnd={() => setDragging(null)}
              onKeyDown={(e) => {
                if (e.key === "ArrowLeft" || e.key === "ArrowUp") {
                  e.preventDefault();
                  move(i, i - 1);
                }
                if (e.key === "ArrowRight" || e.key === "ArrowDown") {
                  e.preventDefault();
                  move(i, i + 1);
                }
              }}
            >
              <GripIcon />
            </button>
            {name(id)}
            <button type="button" className="ai-order-remove" aria-label={`从${INITIATOR_LABEL[initiator]}的列表中移除「${name(id)}」`} onClick={() => setList(list.filter((x) => x !== id))}>
              ×
            </button>
          </li>
        ))}
        <li className="plan-order-chip fixed">常驻补偿池 · 固定在最后</li>
      </ol>
      {candidates.length > 0 && (
        <span className="plan-order-add">
          <Select value="" onChange={(v) => v && setList([...list, v])} placeholder="添加…" ariaLabel={`往${INITIATOR_LABEL[initiator]}的列表中添加额度池`} options={candidates.map((t) => ({ value: t.id, label: t.name }))} />
        </span>
      )}
      {dirty && (
        <span className="plan-order-actions">
          <button type="button" className="graph-btn" onClick={() => setList(saved)}>
            还原
          </button>
          <button type="button" className="graph-btn primary" disabled={busy} onClick={() => run(() => setOrder.mutateAsync({ initiator, poolTypeIds: list }))}>
            {busy ? "保存中…" : "保存"}
          </button>
        </span>
      )}
      {error && <p className="form-error">{error}</p>}
    </div>
  );
}

/** 新建或编辑一种额度池:名称、适用技能(按类别勾选)、限定模型 */
function PoolTypeSheet({ type, onClose }: { type: PoolType | null; onClose: () => void }) {
  const save = useAdminSavePoolType();
  const archive = useAdminArchivePoolType();
  const models = useAdminAiModels();
  const { busy, error, run } = useRunner(onClose);
  const [name, setName] = useState(type?.name ?? "");
  const [skills, setSkills] = useState<Set<string>>(new Set(type?.skills ?? []));
  const [limit, setLimit] = useState<string[] | null>(type?.models ?? null);
  const [open, setOpen] = useState<string | null>(null);
  const toggle = (keys: string[], on: boolean) =>
    setSkills((s) => {
      const next = new Set(s);
      for (const k of keys) {
        if (on) next.add(k);
        else next.delete(k);
      }
      return next;
    });
  const modelOptions = (models.data?.items ?? []).filter((m) => m.scope !== "offline");
  const canArchive = type && !type.archivedAt && !type.plans.length && type.activePools === 0;
  return (
    <SideSheet open title={type ? `编辑额度池 · ${type.name}` : "新建额度池"} onClose={onClose} width={540}>
      {type && (
        <p className="graph-panel-hint">
          {type.plans.length ? `已用于套餐「${type.plans.map((p) => p.name).join("」「")}」· ` : ""}当前 {type.activePools} 份未到期
        </p>
      )}
      <label className="ai-field">
        <span className="ai-field-label">名称</span>
        <input value={name} maxLength={40} onChange={(e) => setName(e.target.value)} />
      </label>
      <p className="row-sub">额度计划、周期和折扣在各套餐中配置（套餐详情 → 修改）；赠送时在发放时设定。可由哪些发起方使用及使用顺序，在「挑池顺序」中配置。</p>
      <div className="ai-field">
        <span className="ai-field-label">适用技能（一个技能可属于多个额度池）</span>
        <div className="plan-skill-groups">
          {SKILL_CATEGORIES.map((c) => {
            const keys = SKILL_CATALOG.filter((s) => s.category === c).map((s) => s.key);
            if (!keys.length) return null;
            const n = keys.filter((k) => skills.has(k)).length;
            return (
              <div key={c} className="plan-skill-group">
                <div className="plan-skill-head">
                  <input
                    type="checkbox"
                    aria-label={`全选${SKILL_CATEGORY_LABEL[c]}`}
                    checked={n === keys.length}
                    ref={(el) => {
                      if (el) el.indeterminate = n > 0 && n < keys.length;
                    }}
                    onChange={(e) => toggle(keys, e.target.checked)}
                  />
                  <button type="button" className="plan-skill-toggle" aria-expanded={open === c} onClick={() => setOpen(open === c ? null : c)}>
                    {SKILL_CATEGORY_LABEL[c]} <span className="row-sub">· {keys.length} 个{n ? `，已选 ${n} 个` : ""}</span>
                  </button>
                </div>
                {open === c && (
                  <div className="plan-skill-list">
                    {keys.map((k) => (
                      <label key={k}>
                        <input type="checkbox" checked={skills.has(k)} onChange={(e) => toggle([k], e.target.checked)} /> {skillLabel(k)} <span className="row-sub mono">{k}</span>
                      </label>
                    ))}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </div>
      <div className="ai-field">
        <span className="ai-field-label">限定模型</span>
        <Tabs
          className="ai-seg"
          label="限定模型"
          value={limit === null ? "any" : "only"}
          onChange={(v) => setLimit(v === "any" ? null : (limit ?? []))}
          items={[
            { value: "any", label: "不限（随技能配置）" },
            { value: "only", label: "仅限指定模型" },
          ]}
        />
        {limit !== null && (
          <div className="plan-skill-list">
            {modelOptions.map((m) => (
              <label key={m.key}>
                <input type="checkbox" checked={limit.includes(m.key)} onChange={(e) => setLimit(e.target.checked ? [...limit, m.key] : limit.filter((k) => k !== m.key))} /> {m.name}{" "}
                <span className="row-sub mono">{m.key}</span>
              </label>
            ))}
          </div>
        )}
      </div>
      <p className="usage-note">修改对之后的调用生效。若某拍已选择这个额度池、而该技能不再适用，将改为自动选择额度池并提示创作者。</p>
      {type && (
        <p className="row-sub">
          归档条件：已从所有套餐中移除，且已发放的额度全部到期。归档后在创建套餐、发放赠送和挑池顺序中均不可选；历史账目和报表照常显示，可随时恢复。
        </p>
      )}
      {error && <p className="form-error">{error}</p>}
      <div className="graph-panel-actions">
        {type && (
          <span className="ai-actions-left">
            <button
              type="button"
              className="graph-btn"
              disabled={busy || (!type.archivedAt && !canArchive)}
              onClick={() => run(() => archive.mutateAsync({ id: type.id, restore: !!type.archivedAt }))}
            >
              {type.archivedAt ? "恢复" : "归档"}
            </button>
          </span>
        )}
        <button type="button" className="graph-btn" onClick={onClose}>
          取消
        </button>
        <button
          type="button"
          className="graph-btn primary"
          disabled={busy || !name.trim() || !skills.size || (limit !== null && !limit.length)}
          onClick={() => run(() => save.mutateAsync({ id: type?.id, input: { name: name.trim(), skills: [...skills], models: limit } }))}
        >
          {busy ? "保存中…" : "保存"}
        </button>
      </div>
    </SideSheet>
  );
}

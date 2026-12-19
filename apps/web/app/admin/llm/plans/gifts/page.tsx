"use client";

/**
 * 管理端 · 套餐与额度池 · 赠送与补偿(ADR-085):每一次独立池发放(赠送、管理员补偿、未交付退还进常驻补偿池)
 * 一行,看用了多少、还剩多少;发放赠送(按用户名或整个套餐,先预览人数和最高成本);收回赠送的剩余点数。
 */
import { type GiftList, type GiftPreview, type PoolType } from "@actiwave/api";
import { useAdminGifts, useAdminPlans, useAdminPoolTypes, useAdminRevokeGift, useAdminSendGift } from "@actiwave/api/react";
import { api } from "@actiwave/api/client";
import { useEffect, useState } from "react";
import { Modal } from "@/components/modal";
import { Select } from "@/components/select";
import { SideSheet } from "@/components/side-sheet";
import { discount, parseDiscount, parsePoints, points, stamp, yuan } from "@/lib/usage-format";
import { PlansPage, ReasonField, reasonOk, useRunner } from "../shared";

type Row = GiftList["items"][number];
type Filter = "all" | "gift" | "compensation";
const KIND_LABEL: Record<Row["kind"], string> = { gift: "赠送", compensation: "管理员补偿", refund: "未交付退还" };

export default function AdminGiftsPage() {
  const gifts = useAdminGifts();
  const [filter, setFilter] = useState<Filter>("all");
  const [sending, setSending] = useState<string | null>(null);
  const [revoking, setRevoking] = useState<Row | null>(null);
  useEffect(() => {
    const user = new URLSearchParams(window.location.search).get("user");
    if (user) setSending(user);
  }, []);
  const rows = (gifts.data?.items ?? []).filter((g) => filter === "all" || (filter === "gift" ? g.kind === "gift" : g.kind !== "gift"));
  return (
    <PlansPage
      active="gifts"
      loading={gifts.isLoading}
      error={gifts.error}
      ready={!!gifts.data}
      toolbar={
        <button type="button" className="graph-btn primary" onClick={() => setSending("")}>
          发放赠送
        </button>
      }
    >
      <div className="usage-filters">
        <span className="ai-seg" role="group" aria-label="来源">
          {(["all", "gift", "compensation"] as const).map((f) => (
            <button key={f} type="button" aria-pressed={filter === f} onClick={() => setFilter(f)}>
              {f === "all" ? "全部" : f === "gift" ? "赠送" : "补偿"}
            </button>
          ))}
        </span>
        <span className="row-sub">每行为一次发放</span>
      </div>
      {rows.length ? (
        <table className="admin-table usage-table">
          <thead>
            <tr>
              <th>额度池</th>
              <th>来源</th>
              <th>发放总量</th>
              <th>已使用</th>
              <th>到期</th>
              <th>发放人</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {rows.map((g) => (
              <tr key={g.changeId} className={g.revokedAt ? "ai-dim" : undefined}>
                <td>
                  <span className="ai-cell-two">
                    <b>{g.poolType.name}</b>
                    {g.discountPermille !== 1000 && <span className="row-sub">折扣 {discount(g.discountPermille)}</span>}
                  </span>
                </td>
                <td>{KIND_LABEL[g.kind]}</td>
                <td>
                  <span className="ai-cell-two">
                    <span>
                      {g.users} 人 × {points(g.perUserMpt)}
                    </span>
                    <span className="row-sub">{g.users === 1 && g.userName ? `${g.userName} · ${g.reason}` : `共 ${points(g.totalMpt)} · ${g.reason}`}</span>
                  </span>
                </td>
                <td>
                  <span className="ai-cell-two">
                    <span>{points(g.usedMpt)}</span>
                    <span className="row-sub">{g.revokedAt ? `${stamp(g.revokedAt)} 已收回` : `剩余 ${points(g.remainingMpt)}`}</span>
                  </span>
                </td>
                <td className="nowrap">{g.expiresAt ? stamp(g.expiresAt) : "长期有效"}</td>
                <td>
                  <span className="ai-cell-two">
                    <span>{g.actor?.name ?? "系统"}</span>
                    <span className="row-sub">{stamp(g.createdAt)}</span>
                  </span>
                </td>
                <td>
                  {g.kind === "gift" && !g.revokedAt && g.remainingMpt > 0 ? (
                    <button type="button" className="graph-btn ghost" onClick={() => setRevoking(g)}>
                      收回余额
                    </button>
                  ) : (
                    "—"
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : (
        <p className="row-sub">还没有发放记录</p>
      )}
      {sending !== null && <GiftSheet usernames={sending} onClose={() => setSending(null)} />}
      {revoking && <RevokeDialog gift={revoking} onClose={() => setRevoking(null)} />}
    </PlansPage>
  );
}

function GiftSheet({ usernames: initial, onClose }: { usernames: string; onClose: () => void }) {
  const types = useAdminPoolTypes();
  const plans = useAdminPlans();
  const send = useAdminSendGift();
  const { busy, error, run } = useRunner(onClose);
  const templates: PoolType[] = (types.data?.items ?? []).filter((t) => t.kind === "normal" && !t.archivedAt);
  const [typeId, setTypeId] = useState("");
  const [target, setTarget] = useState<"users" | "plan">("users");
  const [names, setNames] = useState(initial);
  const [planId, setPlanId] = useState("");
  const [pts, setPts] = useState("");
  const [days, setDays] = useState("30");
  const [disc, setDisc] = useState("1.00");
  const [reason, setReason] = useState("");
  const [preview, setPreview] = useState<GiftPreview | null>(null);
  const [previewError, setPreviewError] = useState<string | null>(null);
  const poolTypeId = typeId || templates[0]?.id || "";
  const mpt = parsePoints(pts);
  const permille = parseDiscount(disc);
  const expiresDays = days.trim() ? Number(days) : null;
  const daysOk = expiresDays === null || (Number.isInteger(expiresDays) && expiresDays >= 1 && expiresDays <= 3650);
  const usernames = names.split(/[\s,，、]+/).map((x) => x.trim()).filter(Boolean);
  const targetInput = target === "users" ? { kind: "users" as const, usernames } : { kind: "plan" as const, planId };
  const ready = !!poolTypeId && !!mpt && permille !== null && daysOk && (target === "users" ? usernames.length > 0 : !!planId);
  const key = JSON.stringify([poolTypeId, targetInput, mpt, expiresDays, permille]);
  useEffect(() => {
    if (!ready) {
      setPreview(null);
      return;
    }
    let live = true;
    const t = setTimeout(() => {
      api.adminPreviewGift({ poolTypeId, target: targetInput, pointsMpt: mpt!, expiresDays, discountPermille: permille! }).then(
        (p) => {
          if (!live) return;
          setPreview(p);
          setPreviewError(null);
        },
        (e: unknown) => live && setPreviewError(e instanceof Error ? e.message : "预览失败"),
      );
    }, 300);
    return () => {
      live = false;
      clearTimeout(t);
    };
    // 输入变化(key)时重新预览
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, ready]);
  const template = templates.find((t) => t.id === poolTypeId);
  return (
    <SideSheet open title="发放赠送" onClose={onClose} width={540}>
      <p className="graph-panel-hint">发放独立额度池，与套餐无关，不改变套餐。</p>
      <div className="ai-field">
        <span className="ai-field-label">额度池模板</span>
        <Select value={poolTypeId} onChange={setTypeId} ariaLabel="额度池模板" options={templates.map((t) => ({ value: t.id, label: t.name }))} />
        <span className="ai-field-hint">
          适用技能沿用所选额度池{template ? `（${template.skills.length} 个技能）` : ""}；如需新的额度池，请先在「额度池」页创建。
        </span>
      </div>
      <div className="ai-field">
        <span className="ai-field-label">发放对象</span>
        <span className="ai-seg" role="group" aria-label="发放对象">
          <button type="button" aria-pressed={target === "users"} onClick={() => setTarget("users")}>
            指定用户
          </button>
          <button type="button" aria-pressed={target === "plan"} onClick={() => setTarget("plan")}>
            整个套餐
          </button>
        </span>
        {target === "users" ? (
          <textarea value={names} rows={3} placeholder="linxia, zhouyu, …" aria-label="用户名" onChange={(e) => setNames(e.target.value)} />
        ) : (
          <Select
            value={planId}
            onChange={setPlanId}
            placeholder="选择套餐"
            ariaLabel="套餐"
            options={(plans.data?.items ?? []).filter((p) => !p.archivedAt).map((p) => ({ value: p.id, label: `${p.name} · ${p.members} 人` }))}
          />
        )}
        <span className="ai-field-hint">
          {target === "users" ? "粘贴用户名，以逗号或换行分隔；无法识别的会列出。" : "发给这个套餐现在的每个人，之后加入的不发。"}
          {preview && preview.unknown.length > 0 && <span className="form-error"> 无法识别：{preview.unknown.join("、")}</span>}
        </span>
      </div>
      <div className="ai-field-row">
        <label className="ai-field">
          <span className="ai-field-label">每人点数</span>
          <input value={pts} inputMode="decimal" onChange={(e) => setPts(e.target.value)} />
        </label>
        <label className="ai-field">
          <span className="ai-field-label">有效期（天）</span>
          <input value={days} inputMode="numeric" placeholder="不设" onChange={(e) => setDays(e.target.value)} />
          <span className="ai-field-hint">{!daysOk ? "1 到 3650 天" : preview?.expiresAt ? `至 ${stamp(preview.expiresAt)}` : "留空则长期有效"}</span>
        </label>
        <label className="ai-field">
          <span className="ai-field-label">折扣</span>
          <input value={disc} inputMode="decimal" onChange={(e) => setDisc(e.target.value)} />
        </label>
      </div>
      <ReasonField value={reason} onChange={setReason} label="原因（必填，创作者可在「我的额度」中查看）" />
      {previewError && <p className="form-error">{previewError}</p>}
      {preview && (
        <p className="plan-summary">
          <b>
            {preview.users.length} 人 × {points(mpt)}
          </b>
          <span className="row-sub"> · 共 {points(preview.totalMpt)} · </span>
          <b>最高 {yuan(preview.maxCostMilli)}</b>
          <span className="row-sub"> · 额度用满时</span>
        </p>
      )}
      <p className="usage-note">确认后每位用户新增一个独立的额度池，立即可用。每人记录一行点数变动，后台记录一条改动。发放有误时可「收回余额」：未使用的额度作废，已使用的部分不追回。</p>
      {error && <p className="form-error">{error}</p>}
      <div className="graph-panel-actions">
        <button type="button" className="graph-btn" onClick={onClose}>
          取消
        </button>
        <button
          type="button"
          className="graph-btn primary"
          disabled={busy || !ready || !preview || preview.unknown.length > 0 || !preview.users.length || !reasonOk(reason)}
          onClick={() => run(() => send.mutateAsync({ poolTypeId, target: targetInput, pointsMpt: mpt!, expiresDays, discountPermille: permille!, reason: reason.trim() }))}
        >
          {busy ? "发放中…" : "确认发放"}
        </button>
      </div>
    </SideSheet>
  );
}

function RevokeDialog({ gift, onClose }: { gift: Row; onClose: () => void }) {
  const revoke = useAdminRevokeGift();
  const { busy, error, run } = useRunner(onClose);
  const [reason, setReason] = useState("");
  return (
    <Modal title={`收回赠送 · ${gift.poolType.name}`} onClose={onClose} width={460}>
      <p className="graph-panel-hint">
        {gift.users} 人还剩 {points(gift.remainingMpt)}，确认后全部作废；已使用的 {points(gift.usedMpt)} 不追回。
      </p>
      <ReasonField value={reason} onChange={setReason} />
      {error && <p className="form-error">{error}</p>}
      <div className="graph-panel-actions">
        <button type="button" className="graph-btn" onClick={onClose}>
          取消
        </button>
        <button type="button" className="graph-btn primary" disabled={busy || !reasonOk(reason)} onClick={() => run(() => revoke.mutateAsync({ changeId: gift.changeId, reason: reason.trim() }))}>
          {busy ? "收回中…" : "确认收回"}
        </button>
      </div>
    </Modal>
  );
}

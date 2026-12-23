"use client";

/**
 * 概览 · 本作品的 AI 花费(ADR-085):「作品设定」卡片右下角写已用多少点,点开看明细。已扣点数按功能和额度池拆分,可看近 7 天、30 天或全部;
 * 未交付退回的不计入。只有作者本人能看到(接口按作者校验)。
 */
import { skillLabel } from "@actiwave/api";
import { useCreatorWorkSpend } from "@actiwave/api/react";
import Link from "next/link";
import { useState } from "react";
import { points } from "@/lib/usage-format";
import { Modal } from "@/components/modal";
import { Tabs } from "@/components/tabs";

const RANGES = [
  [7, "7 天"],
  [30, "30 天"],
  [0, "全部"],
] as const;

export function WorkSpendButton({ projectId }: { projectId: string }) {
  const { data } = useCreatorWorkSpend(projectId, 0);
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" className="row-action overview-spend" onClick={() => setOpen(true)}>
        {data ? (data.calls === 0 ? "还没花点数" : `已用 ${points(data.usedMpt)}`) : "AI 花费"}
      </button>
      {open && (
        <Modal title="本作品的 AI 花费" width={640} onClose={() => setOpen(false)}>
          <WorkSpend projectId={projectId} />
        </Modal>
      )}
    </>
  );
}

function WorkSpend({ projectId }: { projectId: string }) {
  const [days, setDays] = useState<number>(0);
  const { data, error } = useCreatorWorkSpend(projectId, days);
  const max = Math.max(1, ...(data?.bySkill.map((s) => s.usedMpt) ?? []));
  return (
    <div className="work-spend">
      <Tabs
        size="sm"
        label="时间范围"
        value={String(days)}
        onChange={(v) => setDays(Number(v))}
        items={RANGES.map(([v, label]) => ({ value: String(v), label }))}
      />
      {error ? (
        <p className="hint">暂时无法读取花费。</p>
      ) : !data ? (
        <p className="hint">正在读取…</p>
      ) : data.calls === 0 ? (
        <p className="hint">{days ? `近 ${days} 天` : "这部作品"}还没有使用 AI 功能。</p>
      ) : (
        <>
          <div className="work-spend-total">
            <strong>{points(data.usedMpt)}</strong>
            <span>
              {data.calls} 次调用{data.heldMpt > 0 ? ` · 另有 ${points(data.heldMpt)}正在预占` : ""}
            </span>
          </div>
          <div className="work-spend-split">
            <div className="work-spend-bars">
              {data.bySkill.map((s) => (
                <div key={s.skill} className="work-spend-row">
                  <span>{skillLabel(s.skill)}</span>
                  <span className="usage-meter" aria-hidden>
                    <span style={{ width: `${(s.usedMpt / max) * 100}%` }} />
                  </span>
                  <span className="work-spend-num">{points(s.usedMpt)}</span>
                </div>
              ))}
            </div>
            {data.byPool.length > 0 && (
              <div className="work-spend-pools">
                <span className="work-spend-pools-title">按额度池</span>
                {data.byPool.map((p) => (
                  <div key={p.id} className="work-spend-pool">
                    <span>{p.name}</span>
                    <b>{points(p.usedMpt)}</b>
                  </div>
                ))}
              </div>
            )}
          </div>
          {data.undelivered.calls > 0 && (
            <p className="hint">
              有 {data.undelivered.calls} 次渠道已出结果但平台未能取回，{points(data.undelivered.refundedMpt)}已退回，不计入合计。
            </p>
          )}
          <Link className="work-spend-link" href="/create/quota">
            查看用量明细 →
          </Link>
        </>
      )}
    </div>
  );
}

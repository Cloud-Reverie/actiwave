"use client";

/**
 * 技能的「所在的额度池」和最近 7 天的用量(ADR-085):列表一格、详情页两张卡片。
 * 技能属于哪些额度池在「套餐与额度池 · 额度池」页配置,这里只展示;常驻补偿池所有技能都能用,排在最后。
 */
import type { AiSkillInfo } from "@actiwave/api";
import Link from "next/link";
import { count, points } from "@/lib/usage-format";

type SkillPool = AiSkillInfo["pools"][number];

/** 这个额度池在两个发起方的挑池顺序里怎么用 */
function usage(p: SkillPool): { text: string; tone: string } {
  if (p.kind === "compensation") return { text: "最后使用", tone: "offline" };
  if (p.manualRank !== null && p.assistantRank !== null) {
    return p.manualRank === 0 && p.assistantRank === 0 ? { text: "手动与小秘书发起均优先", tone: "creator" } : { text: "手动与小秘书发起均可使用", tone: "creator" };
  }
  if (p.manualRank !== null) return { text: "仅手动发起时使用", tone: "internal" };
  if (p.assistantRank !== null) return { text: "仅小秘书发起时使用", tone: "internal" };
  return { text: "不在挑池顺序中", tone: "warn" };
}

/** 一个发起方的挑池顺序里能用到的额度池(按顺序) */
function orderText(pools: SkillPool[], rank: (p: SkillPool) => number | null): string {
  const list = pools.filter((p) => rank(p) !== null).sort((a, b) => rank(a)! - rank(b)!);
  return list.length ? list.map((p) => p.name).join(" → ") : "无";
}

/** 列表里「所在的额度池」一格:常驻补偿池不列(所有技能都能用) */
export function SkillPoolsCell({ skill }: { skill: AiSkillInfo }) {
  const pools = skill.pools.filter((p) => p.kind !== "compensation");
  if (!pools.length) return <span className="ai-status warn">不在任何额度池</span>;
  return (
    <span className="ai-chips">
      {pools.map((p) => (
        <span key={p.id} className="ai-chip internal">
          {p.name}
        </span>
      ))}
    </span>
  );
}

export function SkillAvgCell({ skill }: { skill: AiSkillInfo }) {
  return skill.recent.avgMpt !== null ? <span>{points(skill.recent.avgMpt)}</span> : <span className="ai-dim">—</span>;
}

export function SkillPoolsCard({ skill }: { skill: AiSkillInfo }) {
  return (
    <section className="ai-skill-card">
      <div className="ai-box-head">
        <h2>所在的额度池</h2>
        <Link href="/admin/llm/plans/pools">前往额度池页修改</Link>
      </div>
      <ul className="ai-pool-list">
        {skill.pools.map((p) => {
          const u = usage(p);
          return (
            <li key={p.id}>
              <span className="ai-cell-two">
                <b>{p.name}</b>
                <span className="row-sub">{p.grant}</span>
              </span>
              <span className={`ai-chip ${u.tone}`}>{u.text}</span>
            </li>
          );
        })}
      </ul>
      <p className="admin-page-hint ai-note">
        按发起方的挑池顺序，选用第一个余额足够的额度池。手动发起：{orderText(skill.pools, (p) => p.manualRank)}；小秘书发起：
        {orderText(skill.pools, (p) => p.assistantRank)}。
      </p>
    </section>
  );
}

export function SkillRecentCard({ skill }: { skill: AiSkillInfo }) {
  const r = skill.recent;
  return (
    <section className="ai-skill-card">
      <h2>最近 7 天</h2>
      <div className="ai-kpis">
        <div>
          <span className="ai-field-label">调用</span>
          <b>{count(r.calls)} 次</b>
          <span className="row-sub">{r.calls ? `失败 ${((r.failed / r.calls) * 100).toFixed(1)}%` : "没有调用"}</span>
        </div>
        <div>
          <span className="ai-field-label">单次平均</span>
          <b>{r.avgMpt !== null ? points(r.avgMpt) : "—"}</b>
          <span className="row-sub">按实际扣点的均值</span>
        </div>
        <div>
          <span className="ai-field-label">合计消耗</span>
          <b>{points(r.totalMpt)}</b>
          <span className="row-sub">约 ${(r.totalMpt / 100_000).toFixed(2)} · 成本 ¥{(r.costMilli / 1000).toFixed(2)}</span>
        </div>
      </div>
    </section>
  );
}

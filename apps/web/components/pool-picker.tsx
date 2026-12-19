"use client";

/**
 * 扣费额度池选择(ADR-085):本拍生成设置里的一行。默认「自动」(按挑池顺序选第一个余额足够的);
 * 也可以指定一个能用于这个技能的额度池,只从它扣,不够就不受理。常驻补偿池不能指定,总在最后自动使用。
 */
import { useCreatorCredits } from "@actiwave/api/react";
import type { CreditPool } from "@actiwave/api";
import Link from "next/link";
import { Select } from "@/components/select";
import { points } from "@/lib/usage-format";

interface PoolOption {
  id: string;
  name: string;
  balanceMpt: number;
  rank: number;
}

/** 手动发起能用、包含这个技能的额度池,按类型合并余额(同类型的几份赠送合在一起),按挑池顺序排 */
export function poolOptions(pools: readonly CreditPool[], skill: string): PoolOption[] {
  const out = new Map<string, PoolOption>();
  for (const p of pools) {
    if (p.kind === "compensation" || p.manualRank === null) continue;
    if (p.skills !== null && !p.skills.includes(skill)) continue;
    const o = out.get(p.poolTypeId) ?? { id: p.poolTypeId, name: p.name, balanceMpt: 0, rank: p.manualRank };
    o.balanceMpt += p.balanceMpt;
    out.set(p.poolTypeId, o);
  }
  return [...out.values()].sort((a, b) => a.rank - b.rank);
}

export function PoolPicker({
  skill,
  value,
  onChange,
  estimateMpt,
  disabled,
}: {
  skill: string;
  /** 额度池类型 id;undefined = 自动 */
  value: string | undefined;
  onChange: (id: string | undefined) => void;
  /** 这次大约扣多少(点数),用来提示「自动」会落到哪个额度池 */
  estimateMpt?: number;
  disabled?: boolean;
}) {
  const credits = useCreatorCredits();
  const options = poolOptions(credits.data?.pools ?? [], skill);
  const need = estimateMpt ?? 0;
  const auto = options.find((o) => o.balanceMpt >= need && o.balanceMpt > 0);
  const picked = value ? options.find((o) => o.id === value) : undefined;
  const short = picked && need > 0 && picked.balanceMpt < need;
  return (
    <div className="pool-picker">
      <Select<string>
        size="sm"
        ariaLabel="扣费额度池"
        value={picked ? picked.id : "auto"}
        disabled={disabled || !credits.data}
        onChange={(v) => onChange(v === "auto" ? undefined : v)}
        options={[
          { value: "auto", label: auto ? `自动 · ${auto.name} · 余额 ${points(auto.balanceMpt)}` : "自动（按挑池顺序）" },
          ...options.map((o) => ({ value: o.id, label: `${o.name} · 余额 ${points(o.balanceMpt)}` })),
        ]}
      />
      {short ? (
        <small className="pool-picker-warn">「{picked.name}」余额不足本次预估，指定额度池时不会改用其他额度池。</small>
      ) : value && !picked ? (
        <small className="pool-picker-warn">之前选的额度池不能用于这项功能，这次自动选择。</small>
      ) : null}
      <Link href="/create/quota" className="pool-picker-link">
        查看余额
      </Link>
    </div>
  );
}

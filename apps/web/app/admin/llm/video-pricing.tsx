"use client";

/**
 * 视频模型按分辨率配价(ADR-078):每档一个价,单位二选一。
 * 按秒:千分之一元每秒;按百万 token:千分之一元每百万 token(Seedance 类按渠道回报的用量结算)。
 * 档位来自模型能力表;库里已有、能力表里没有的档也列出来,免得保存时被悄悄丢掉。全部留空 = 清除分档价,回到 6/10 秒两档价。
 */
import type { LlmModelInfo, VideoPricing } from "@actiwave/api";
import { api } from "@actiwave/api/client";
import { useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { Select } from "@/components/select";

const UNIT_LABEL: Record<VideoPricing["unit"], string> = {
  second: "按秒（毫元/秒）",
  mtoken: "按百万 token（毫元/百万 token）",
};

export function VideoPricingEditor({ model }: { model: LlmModelInfo }) {
  const qc = useQueryClient();
  const current = model.videoPricing;
  const tiers = [...model.videoResolutions];
  for (const key of Object.keys(current?.rates ?? {})) {
    if (!tiers.some((t) => t.toLowerCase() === key.toLowerCase())) tiers.push(key);
  }
  const [unit, setUnit] = useState<VideoPricing["unit"]>(current?.unit ?? "second");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const rateOf = (tier: string) => {
    const hit = Object.entries(current?.rates ?? {}).find(([k]) => k.toLowerCase() === tier.toLowerCase());
    return hit ? String(hit[1]) : "";
  };

  if (tiers.length === 0) {
    return <span>能力表认不出这个模型，没有分辨率档可配</span>;
  }
  return (
    <form
      method="post"
      className="admin-inline-form"
      onSubmit={async (e) => {
        e.preventDefault();
        if (busy) return;
        setBusy(true);
        setError("");
        const form = new FormData(e.currentTarget);
        const rates: Record<string, number> = {};
        for (const tier of tiers) {
          const raw = form.get(`rate:${tier}`);
          if (raw !== null && raw !== "") rates[tier] = Number(raw);
        }
        try {
          await api.adminLlmModelPricing(model.id, { videoPricing: Object.keys(rates).length ? { unit, rates } : null });
          await qc.invalidateQueries({ queryKey: ["admin", "llm", "models"] });
        } catch (err) {
          setError(err instanceof Error ? err.message : "保存失败");
        } finally {
          setBusy(false);
        }
      }}
    >
      <Select<VideoPricing["unit"]>
        value={unit}
        onChange={setUnit}
        options={(Object.keys(UNIT_LABEL) as Array<VideoPricing["unit"]>).map((value) => ({ value, label: UNIT_LABEL[value] }))}
      />
      {tiers.map((tier) => (
        <label key={tier}>
          {tier}{" "}
          <input name={`rate:${tier}`} type="number" min="0" max="2000000000" defaultValue={rateOf(tier)} placeholder="未配置" style={{ width: 90 }} />
        </label>
      ))}
      <button disabled={busy}>保存分档价</button>
      {error && <span role="alert">{error}</span>}
    </form>
  );
}

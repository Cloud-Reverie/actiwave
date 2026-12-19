"use client";

/**
 * 价目编辑:按模型的模态给出能用的计价单位,视频按分辨率或时长分档。没填的档不计价(受理时选到它会被拒绝)。
 * 成本价(ADR-082)按渠道币种的元(美元)填写,最多六位小数,存成微元;
 * 手填的售价(ADR-085)按点数填写,最多三位小数,存成千分之一点。
 */
import {
  MODALITY_UNITS,
  checkPriceTable,
  type Currency,
  type PriceModality,
  type PriceTable,
  type PriceUnit,
} from "@actiwave/api";
import { Select } from "@/components/select";
import { useState } from "react";
import { CURRENCY_LABEL, formatMicro, formatMilli, parseMilli, parseMoney, unitLabel } from "./labels";

/** cost = 成本价(渠道币种);sale = 手填售价(点数) */
export type PriceKind = "cost" | "sale";
const FORMAT: Record<PriceKind, (v: number) => string> = { cost: formatMicro, sale: formatMilli };
const PARSE: Record<PriceKind, (t: string) => number | null> = { cost: parseMoney, sale: parseMilli };
const DIGITS: Record<PriceKind, string> = { cost: "最多六位小数", sale: "最多三位小数" };

/** 编辑中的一条:单价或若干档(金额是输入框里的文字) */
interface DraftEntry {
  unit: PriceUnit;
  /** 不分档(一个单价);分档的单位也可以所有档同一价 */
  single: boolean;
  price: string;
  tiers: Array<{ name: string; price: string }>;
}

/** 视频、配音只能选一种计价单位;文本可以同时有输入、输出和缓存价 */
const SINGLE_CHOICE: Partial<Record<PriceModality, PriceUnit[]>> = {
  video: ["second", "video_mtok", "clip"],
  audio: ["kchar", "call"],
};

/** 分档的常用档名(一键加上) */
const TIER_HINTS: Partial<Record<PriceUnit, string[]>> = {
  second: ["480p", "720p", "768P", "1080p", "2K"],
  video_mtok: ["480p", "720p", "1080p"],
  clip: ["6s", "10s"],
};

const TIERED: ReadonlySet<PriceUnit> = new Set(["second", "video_mtok", "clip"]);

/** 一条空的(分档的单位带上能力表里的档) */
function blankEntry(unit: PriceUnit, tierNames: { resolutions: string[]; durations: number[] }): DraftEntry {
  const names = !TIERED.has(unit) ? [] : unit === "clip" ? tierNames.durations.map((d) => `${d}s`) : tierNames.resolutions;
  return { unit, single: !TIERED.has(unit), price: "", tiers: names.map((name) => ({ name, price: "" })) };
}

function draftOf(modality: PriceModality, table: PriceTable | null, tierNames: { resolutions: string[]; durations: number[] }, kind: PriceKind): DraftEntry[] {
  const fmt = FORMAT[kind];
  const units = SINGLE_CHOICE[modality]
    ? [table?.[0]?.unit ?? SINGLE_CHOICE[modality]![0]!]
    : MODALITY_UNITS[modality].allowed;
  return units.map((unit) => {
    const blank = blankEntry(unit, tierNames);
    const e = table?.find((x) => x.unit === unit);
    if (!e) return blank;
    const names = [...new Set([...blank.tiers.map((t) => t.name), ...Object.keys(e.tiers ?? {})])];
    return {
      unit,
      single: e.price !== undefined,
      price: e.price !== undefined ? fmt(e.price) : "",
      tiers: names.map((name) => ({ name, price: e.tiers?.[name] !== undefined ? fmt(e.tiers[name]!) : "" })),
    };
  });
}

/** 编辑中的价目 → 价目表;写错的金额返回原因 */
function tableOf(modality: PriceModality, draft: DraftEntry[], kind: PriceKind): { table: PriceTable } | { error: string } {
  const parse = PARSE[kind];
  const table: PriceTable = [];
  for (const d of draft) {
    const label = unitLabel(d.unit);
    if (!d.single) {
      const tiers: Record<string, number> = {};
      for (const t of d.tiers) {
        const v = parse(t.price);
        if (v === null) continue;
        if (Number.isNaN(v)) return { error: `「${label}」${t.name} 档的${kind === "sale" ? "点数" : "金额"}写得不对(${DIGITS[kind]})` };
        tiers[t.name] = v;
      }
      if (Object.keys(tiers).length) table.push({ unit: d.unit, tiers });
    } else {
      const v = parse(d.price);
      if (v === null) continue;
      if (Number.isNaN(v)) return { error: `「${label}」的${kind === "sale" ? "点数" : "金额"}写得不对(${DIGITS[kind]})` };
      table.push({ unit: d.unit, price: v });
    }
  }
  const problem = checkPriceTable(modality, table);
  return problem ? { error: kind === "sale" ? `售价:${problem}` : problem } : { table };
}

export function PriceEditor({
  modality,
  currency,
  initial,
  tierNames,
  onChange,
  kind = "cost",
}: {
  modality: PriceModality;
  /** 成本价的币种(售价按点数填,不用它) */
  currency: Currency;
  kind?: PriceKind;
  /** 现有价目(新建时 null) */
  initial: PriceTable | null;
  /** 能力表里的分档(新建时为空,手动加档) */
  tierNames: { resolutions: string[]; durations: number[] };
  onChange: (result: { table: PriceTable } | { error: string }) => void;
}) {
  const [draft, setDraftState] = useState<DraftEntry[]>(() => draftOf(modality, initial, tierNames, kind));
  const [newTier, setNewTier] = useState("");
  const setDraft = (next: DraftEntry[]) => {
    setDraftState(next);
    onChange(tableOf(modality, next, kind));
  };
  const choices = SINGLE_CHOICE[modality];
  const sign = kind === "sale" ? "" : currency === "USD" ? "$" : "¥";
  const after = kind === "sale" ? "点" : "";
  const priceName = kind === "sale" ? "售价" : "成本价";
  const unitNote = kind === "sale" ? "点数" : CURRENCY_LABEL[currency];

  const addTier = (index: number, name: string) => {
    const n = name.trim();
    const d = draft[index]!;
    if (!n || d.tiers.some((t) => t.name.toLowerCase() === n.toLowerCase())) return;
    setDraft(draft.map((x, i) => (i === index ? { ...x, tiers: [...x.tiers, { name: n, price: "" }] } : x)));
    setNewTier("");
  };

  return (
    <div className="ai-price-editor">
      {choices && (
        <div className="ai-field">
          <span className="ai-field-label">计价方式</span>
          <Select<PriceUnit>
            value={draft[0]!.unit}
            onChange={(unit) => setDraft([blankEntry(unit, tierNames)])}
            options={choices.map((value) => ({ value, label: unitLabel(value) }))}
          />
        </div>
      )}
      {draft.map((d, index) => (
        <div key={d.unit} className="ai-price-entry">
          {!d.single ? (
            <>
              <span className="ai-field-label">{unitLabel(d.unit)}（{unitNote}，按档填，没填的档不能用）</span>
              <table className="admin-table compact">
                <thead>
                  <tr>
                    <th>{d.unit === "clip" ? "时长" : "分辨率"}</th>
                    <th>{priceName}</th>
                    <th />
                  </tr>
                </thead>
                <tbody>
                  {d.tiers.map((t, ti) => (
                    <tr key={t.name}>
                      <td className="mono">{t.name}</td>
                      <td>
                        <span className="ai-money">
                          {sign}
                          <input
                            inputMode="decimal"
                            aria-label={`${t.name} 档${priceName}`}
                            value={t.price}
                            placeholder="未配置"
                            onChange={(e) =>
                              setDraft(draft.map((x, i) => (i === index ? { ...x, tiers: x.tiers.map((y, j) => (j === ti ? { ...y, price: e.target.value } : y)) } : x)))
                            }
                          />
                          {after}
                        </span>
                      </td>
                      <td className="right">
                        <button
                          type="button"
                          className="link-btn danger"
                          onClick={() => setDraft(draft.map((x, i) => (i === index ? { ...x, tiers: x.tiers.filter((_, j) => j !== ti) } : x)))}
                        >
                          去掉
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
              <div className="ai-tier-add">
                <input
                  placeholder={d.unit === "clip" ? "加一档，如 6s" : "加一档，如 720p"}
                  value={newTier}
                  onChange={(e) => setNewTier(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") {
                      e.preventDefault();
                      addTier(index, newTier);
                    }
                  }}
                />
                <button type="button" className="graph-btn" disabled={!newTier.trim()} onClick={() => addTier(index, newTier)}>
                  加档
                </button>
                {d.unit !== "clip" && (
                  <button type="button" className="link-btn" onClick={() => setDraft(draft.map((x, i) => (i === index ? { ...x, single: true } : x)))}>
                    改成所有档同一价
                  </button>
                )}
                {(TIER_HINTS[d.unit] ?? [])
                  .filter((h) => !d.tiers.some((t) => t.name.toLowerCase() === h.toLowerCase()))
                  .map((h) => (
                    <button key={h} type="button" className="link-btn" onClick={() => addTier(index, h)}>
                      + {h}
                    </button>
                  ))}
              </div>
            </>
          ) : (
            <label className="ai-field">
              <span className="ai-field-label">
                {unitLabel(d.unit)}
                {modality === "chat" && (d.unit === "cache_read_mtok" || d.unit === "cache_write_mtok") ? "（可空）" : ""}
              </span>
              <span className="ai-money">
                {sign}
                <input
                  inputMode="decimal"
                  aria-label={`${unitLabel(d.unit)}${priceName}`}
                  value={d.price}
                  placeholder="未配置"
                  onChange={(e) => setDraft(draft.map((x, i) => (i === index ? { ...x, price: e.target.value } : x)))}
                />
                {after}
              </span>
              {TIERED.has(d.unit) && d.unit !== "clip" && (
                <button type="button" className="link-btn" onClick={() => setDraft(draft.map((x, i) => (i === index ? { ...x, single: false } : x)))}>
                  改成按分辨率分档
                </button>
              )}
            </label>
          )}
        </div>
      ))}
    </div>
  );
}

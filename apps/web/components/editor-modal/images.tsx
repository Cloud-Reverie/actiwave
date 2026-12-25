"use client";

/**
 * 编辑弹层里出图的零件(分镜的 AI 图片节点和「人物与场景」的图共用):
 * 正在用的那张、出过的各轮候选(点一张就用它)、每轮张数和图片模型两行设置。
 */
import { useEffect, useState } from "react";
import { formatPts } from "@actiwave/canvas-model";
import type { ImageModelOption } from "@actiwave/api";
import { Tabs } from "@/components/tabs";
import type { LowRow } from "./parts";

export interface ImageCandidate {
  key: string;
  status: string;
  url: string | null | undefined;
  /** 没出来的原因 */
  error?: string | null;
}
export interface ImageRound {
  round: string;
  candidates: readonly ImageCandidate[];
}

export const isDrawing = (status: string) => status === "pending" || status === "generating";

/** 看的是哪一轮(0 = 最新);新出一轮时回到最新 */
export function useRound<R extends { round: string }>(rounds: readonly R[]) {
  const [index, setIndex] = useState(0);
  const latest = rounds[0]?.round;
  useEffect(() => setIndex(0), [latest]);
  const at = Math.min(index, Math.max(0, rounds.length - 1));
  return { round: rounds[at] as R | undefined, index: at, no: rounds.length - at, setIndex } as const;
}

export function ImagePreview({ url, alt, empty, ratio }: { url: string | null | undefined; alt: string; empty: string; ratio?: string }) {
  const style = ratio ? { aspectRatio: ratio } : undefined;
  return url ? (
    // eslint-disable-next-line @next/next/no-img-element -- 素材直出,不走 next/image
    <img className="shc-preview-media contain" src={url} alt={alt} style={style} />
  ) : (
    <div className="shc-preview-empty" style={style}>
      {empty}
    </div>
  );
}

/** 一轮的候选,点一张就用它;ratio = 缩略图的宽高比(缺省 3 / 2) */
export function ImageRounds({
  rounds,
  index,
  onIndex,
  pickedKey,
  locked,
  onPick,
  ratio,
}: {
  rounds: readonly ImageRound[];
  index: number;
  onIndex: (index: number) => void;
  pickedKey: string | undefined;
  locked: boolean;
  onPick: (key: string) => void;
  ratio?: string;
}) {
  const round = rounds[index];
  if (!round) return null;
  return (
    <>
      <div className="shc-rounds">
        <span className="shc-preview-cap">
          第 {rounds.length - index} 轮，共 {rounds.length} 轮 · 点一张就用它
        </span>
        {rounds.length > 1 && (
          <span className="shc-modal-step">
            <button type="button" className="shc-icon-btn" aria-label="更早的一轮" disabled={index >= rounds.length - 1} onClick={() => onIndex(index + 1)}>
              ←
            </button>
            <button type="button" className="shc-icon-btn" aria-label="更新的一轮" disabled={index <= 0} onClick={() => onIndex(index - 1)}>
              →
            </button>
          </span>
        )}
      </div>
      <div className="shc-candidates" role="list">
        {round.candidates.map((c, i) => {
          const ready = c.status === "ready" && c.url;
          const picked = c.key === pickedKey;
          return (
            <button
              key={c.key}
              type="button"
              role="listitem"
              className={`shc-candidate${picked ? " picked" : ""}`}
              style={ratio ? { aspectRatio: ratio } : undefined}
              disabled={!ready || locked}
              aria-pressed={picked}
              aria-label={`第 ${i + 1} 张${picked ? "（正在用）" : ""}`}
              title={!ready && c.error ? c.error : undefined}
              onClick={() => ready && !picked && onPick(c.key)}
            >
              {ready ? (
                // eslint-disable-next-line @next/next/no-img-element -- 素材直出,不走 next/image
                <img src={c.url!} alt="" />
              ) : (
                <span>{isDrawing(c.status) ? "出图中" : "没出来"}</span>
              )}
              {picked && <i aria-hidden>✓</i>}
            </button>
          );
        })}
      </div>
    </>
  );
}

/** 「每轮张数」一行:选的就是默认值时存空 */
export function countRow({ value, fallback, max, onChange }: { value: number | undefined; fallback: number; max: number; onChange: (n: number | undefined) => void }): LowRow {
  const now = value ?? fallback;
  return {
    key: "count",
    label: "每轮张数",
    value: `${now} 张`,
    editor: (
      <Tabs
        className="shc-seg"
        size="sm"
        label="每轮张数"
        value={String(now)}
        onChange={(v) => {
          const n = Number(v);
          onChange(n === fallback ? undefined : n);
        }}
        items={Array.from({ length: max }, (_, i) => ({ value: String(i + 1), label: `${i + 1} 张` }))}
      />
    ),
  };
}

/** 「默认模型」在分段控件里的值(模型标识不会是它) */
const DEFAULT_MODEL = "__default";

const priceText = (m: ImageModelOption) => (m.local ? "0 点" : `每张 ${formatPts(m.perImageMpt)}`);

const localHint = (local: NonNullable<ImageModelOption["local"]>) =>
  local.problem ??
  (local.online
    ? `在你的电脑「${local.device ?? "未命名"}」上出图，使用你的 ChatGPT 额度，不扣点数。`
    : `你的电脑「${local.device ?? "未命名"}」现在离线，出图会等它上线；不会自动改用平台模型。`);

/**
 * 「图片模型」一行:不选 = 跟后台的默认;选的是模型标识(ADR-082),它下线或不在了出图会被拦下,要另选一个。
 * 「我的 Codex（本机）」(ADR-092 第三期):「创作时默认使用我的 Codex」开着时,「默认」出图走它。
 * own = 选了别的模型时管多大范围(「只这个节点用它」)。
 */
export function imageModelRow({ models, value, own, onChange }: { models: readonly ImageModelOption[] | undefined; value: string | undefined; own: string; onChange: (key: string | undefined) => void }): LowRow {
  const local = models?.find((m) => m.local);
  const fallback = local?.local?.defaultOn ? local : models?.find((m) => m.isDefault);
  const chosen = value ? models?.find((m) => m.key === value) : undefined;
  const text = !value
    ? fallback ? `默认（${fallback.label}）` : "默认"
    : chosen
      ? chosen.offline ? `${chosen.label}（${chosen.local ? "已停用" : "已下线"}）` : chosen.label
      : models === undefined ? "已选" : "选的模型已经不在了，请换一个";
  return {
    key: "model",
    label: "图片模型",
    value: text,
    editor: (
      <div className="shc-field">
        <Tabs
          className="shc-seg"
          size="sm"
          label="图片模型"
          value={value ?? DEFAULT_MODEL}
          onChange={(v) => onChange(v === DEFAULT_MODEL ? undefined : v)}
          items={[
            { value: DEFAULT_MODEL, label: fallback ? `默认 · ${fallback.label} · ${priceText(fallback)}` : "默认" },
            ...(models ?? [])
              .filter((m) => m !== fallback && (!m.offline || value === m.key))
              .map((m) => (m.offline
                ? { value: m.key, label: `${m.label}（${m.local ? "已停用" : "已下线"}）`, disabled: true }
                : { value: m.key, label: `${m.label} · ${priceText(m)}` })),
          ]}
        />
        <p className="shc-hint-text">
          {models === undefined
            ? "模型列表暂时读不到。"
            : chosen?.local
              ? localHint(chosen.local)
              : chosen?.offline || (value && !chosen)
                ? "选的模型已下线，出图前请换一个，或者改回「默认」。"
                : !value && fallback?.local
                  ? `「默认」现在是我的 Codex（在「自带模型」里可以关掉）。${localHint(fallback.local)}`
                  : models.length <= 1
                    ? "后台现在只开放了这一个出图模型。"
                    : `「默认」跟着后台的设置走；选了别的，${own}。`}
        </p>
      </div>
    ),
  };
}

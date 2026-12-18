"use client";

/**
 * 本拍生成设置(分镜改版第 2B 期,方案「视频生成设置怎么藏起来」):节拍弹层页脚「生成视频」左边的一行摘要,
 * 点开在它上方弹出小层。从上到下:范围说明和「恢复作品默认」、模型卡片、分辨率、时长(只显示)、扣费额度池(ADR-085)、能力提醒、
 * 预计消耗的点数,
 * 最下面「应用到本镜所有拍」和「完成」。改动和弹层里别的字段一样自动保存(画布板 beats[].gen),没有取消;
 * Esc 或点外面收起。
 */
import { useEffect, useRef, useState } from "react";
import {
  estimateText,
  nextBeatGen,
  pricingNote,
  type BeatGenSettings,
  type BeatPortsView,
  type GenVideoModel,
  type WorkVideoDefaults,
} from "@actiwave/canvas-model";
import { ModelCards, ResolutionChips } from "@/components/gen-model-picker";
import { PoolPicker } from "@/components/pool-picker";
import { usePoolChoice } from "@/lib/pool-choice";

type BeatGen = { modelKey: string; resolution?: string } | undefined;

export interface GenSettingsAsideProps {
  settings: BeatGenSettings;
  models: readonly GenVideoModel[];
  work: WorkVideoDefaults;
  /** 当前模型下这一拍三个画面口的样子(能力提醒用) */
  ports?: BeatPortsView;
  /** 这一拍要发出去的视频提示词有多少字 */
  promptChars: number;
  /** 这一镜有几拍(「应用到本镜所有拍」) */
  beatCount: number;
  /** 不能改的原因(只读、正在看译文等) */
  locked?: string | null;
  onSet: (gen: BeatGen) => void;
  onApplyAll: (gen: BeatGen) => void;
}

const PORT_LABEL = { first: "首帧", last: "尾帧", refs: "参考图" } as const;

/** 摘要:「默认 · Seedance 2.5 · 720p · 4 秒 · 约 60.5 点」,改过的拍开头写「本拍单独」 */
export function genSummaryText(s: BeatGenSettings): string {
  if (!s.model) return "后台还没有可用的视频模型";
  if (s.blocked) return `${s.overridden ? "本拍单独" : "默认"} · ${s.model.label}（已下线）· 请换一个模型`;
  return [s.overridden ? "本拍单独" : "默认", s.model.label, s.resolution, `${s.durationSec} 秒`, s.estimate !== undefined ? estimateText(s.estimate) : undefined]
    .filter(Boolean)
    .join(" · ");
}

/** 节拍时长落不到模型范围时写出取整结果 */
function durationNote(s: BeatGenSettings): string | undefined {
  if (!s.model || s.durationSec === s.beatSec) return undefined;
  const caps = s.model.capabilities;
  const how = caps.durations.length > 0 ? "最近的一档" : caps.durationRange && s.durationSec === caps.durationRange.min && s.beatSec < s.durationSec ? "最短的" : caps.durationRange && s.durationSec === caps.durationRange.max && s.beatSec > s.durationSec ? "最长的" : "";
  return how ? `节拍 ${s.beatSec} 秒，按模型${how} ${s.durationSec} 秒生成` : `节拍 ${s.beatSec} 秒，按 ${s.durationSec} 秒生成`;
}

/** 换模型之后这一拍已经接上的东西用不上、提示词超长:底部一行行黄字 */
export function capabilityWarnings(s: BeatGenSettings, ports: BeatPortsView | undefined, promptChars: number): string[] {
  const out: string[] = [];
  if (!s.model) return out;
  for (const port of ["first", "last", "refs"] as const) {
    const st = ports?.[port];
    if (!st || Object.keys(st.unusable).length === 0) continue;
    if (port === "refs" && st.enabled) out.push(`参考图接了 ${st.used} 张，${s.model.label} 最多带 ${st.limit} 张，生成前会问你`);
    else out.push(`${PORT_LABEL[port]}用不上，生成前会问你`);
  }
  const max = s.model.capabilities.maxPromptChars;
  if (promptChars > max) out.push(`视频提示词 ${promptChars} 字，超过 ${s.model.label} 的 ${max} 字上限`);
  return out;
}

export function GenSettingsAside(props: GenSettingsAsideProps) {
  const { settings: s } = props;
  const [open, setOpen] = useState(false);
  const [pool, setPool] = usePoolChoice();
  const box = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  /** 小层固定在摘要上方、右边对齐(弹层外壳裁掉溢出的部分,所以不跟着弹层定位) */
  const [place, setPlace] = useState<{ right: number; bottom: number; maxHeight: number } | null>(null);
  useEffect(() => {
    if (!open) return;
    const measure = () => {
      const r = trigger.current?.getBoundingClientRect();
      if (r) setPlace({ right: Math.max(8, window.innerWidth - r.right), bottom: window.innerHeight - r.top + 8, maxHeight: Math.max(200, r.top - 16) });
    };
    measure();
    const onDown = (e: MouseEvent) => {
      if (box.current && !box.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("mousedown", onDown);
    window.addEventListener("resize", measure);
    return () => {
      document.removeEventListener("mousedown", onDown);
      window.removeEventListener("resize", measure);
    };
  }, [open]);

  const model = s.model;
  const pickModel = (modelKey: string) => props.onSet(nextBeatGen(props.models, props.work, { modelKey }));
  const pickRes = (resolution: string) => model && props.onSet(nextBeatGen(props.models, props.work, { modelKey: model.key, resolution }));
  // 已下线的模型不能带到别的拍上
  const current: BeatGen = s.overridden && model && !s.blocked ? { modelKey: model.key, ...(s.resolution ? { resolution: s.resolution } : {}) } : undefined;
  const warnings = capabilityWarnings(s, props.ports, props.promptChars);
  const note = durationNote(s);
  const locked = Boolean(props.locked);

  return (
    <div
      className="shc-gen"
      ref={box}
      onKeyDown={(e) => {
        if (e.key === "Escape" && open) {
          e.preventDefault();
          setOpen(false);
        }
      }}
    >
      <button
        ref={trigger}
        type="button"
        className={`shc-gen-summary${s.overridden ? " own" : ""}${warnings.length > 0 || s.notices.length > 0 || s.blocked ? " warn" : ""}`}
        aria-expanded={open}
        aria-haspopup="dialog"
        title="本拍生成设置"
        onClick={() => setOpen((o) => !o)}
      >
        {genSummaryText(s)}
      </button>
      {open && place && (
        <div className="shc-gen-pop" role="dialog" aria-label="本拍生成设置" data-shc-popover style={place}>
          <header className="shc-gen-head">
            <div>
              <h4>本拍生成设置</h4>
              <p>{s.overridden ? "只改这一拍，和作品默认不同" : "现在跟作品默认一样"}</p>
            </div>
            <button type="button" className="shc-link-btn" disabled={!s.overridden || locked} onClick={() => props.onSet(undefined)}>
              恢复作品默认
            </button>
          </header>
          {s.blocked && <p className="shc-gen-warn">{s.blocked}</p>}
          {s.notices.map((n) => (
            <p key={n} className="shc-gen-warn">
              {n}
            </p>
          ))}
          {!model ? (
            <p className="shc-gen-warn">后台还没有可用的视频模型，请管理员在后台配好渠道和价格。</p>
          ) : (
            <>
              <section className="shc-gen-sec">
                <h5>模型</h5>
                <ModelCards
                  name="shc-gen-model"
                  models={props.models}
                  selected={model.key}
                  tag={s.workModel ? { key: s.workModel.key, text: "作品默认" } : undefined}
                  disabled={locked}
                  onPick={pickModel}
                />
              </section>
              {!s.blocked && model.capabilities.resolutions.length > 0 && (
                <section className="shc-gen-sec">
                  <h5>分辨率</h5>
                  <ResolutionChips name="shc-gen-res" model={model} selected={s.resolution} disabled={locked} onPick={pickRes} />
                </section>
              )}
              <section className="shc-gen-sec">
                <h5>时长</h5>
                <p className="shc-gen-line">
                  {s.durationSec} 秒 · 跟节拍时长，在左栏「时长」里改
                  {note && <small>{note}</small>}
                </p>
              </section>
              <section className="shc-gen-sec">
                <h5>扣费额度池</h5>
                <PoolPicker skill="video.beat" value={pool} onChange={setPool} estimateMpt={s.estimate?.mpt} disabled={locked} />
              </section>
              {warnings.map((w) => (
                <p key={w} className="shc-gen-warn">
                  {w}
                </p>
              ))}
              <p className="shc-gen-total">
                <strong>预计消耗{s.estimate !== undefined ? ` ${estimateText(s.estimate)}` : "算不出来（这一档没配价格）"}</strong>
                <small>{pricingNote(model.price)} · 完成后按实际用量结算</small>
              </p>
            </>
          )}
          {props.locked && <p className="shc-gen-line">{props.locked}</p>}
          <footer className="shc-gen-foot">
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              disabled={locked || props.beatCount < 2}
              title={props.beatCount < 2 ? "这一镜只有这一拍" : undefined}
              onClick={() => props.onApplyAll(current)}
            >
              应用到本镜所有拍
            </button>
            <button type="button" className="btn btn-primary btn-sm" onClick={() => setOpen(false)}>
              完成
            </button>
          </footer>
        </div>
      )}
    </div>
  );
}

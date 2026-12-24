"use client";
/**
 * 试玩变量面板(整改计划 3.1):草稿试玩时在侧边显示当前变量,可以直接改值跳测。
 * 改值只影响这次试玩(写进草稿试玩存档),不改作品。停在选择卡时按新值重新判定选项是否可选。
 */
import { useState } from "react";
import { varKeyOf, type VarValue } from "@actiwave/dsl";
import type { PlayerDebugApi } from "@actiwave/runtime-react";
import type { PlayBundle } from "@actiwave/runtime-core";

/**
 * 草稿试玩的调试条:作品加了别的语言时先给一个语言切换(ADR-074,同设置页「语言」,界面和内容一起换,
 * 存档不变);换到别的语言且作品有配音时再给配音语言(同设置页,第 4 期),最后是变量面板。
 */
export function PlaytestDebug({ bundle, api, from }: {
  bundle: PlayBundle;
  api: PlayerDebugApi;
  /** 从章节路线上的某一处开始的试玩(ADR-097) */
  from?: { label: string; onAgain: () => void; onBack: () => void };
}) {
  const multi = api.languages.length > 1;
  return (
    <div className={`playtest-debug ${api.state?.phase === "route" ? "aside" : ""}`} onClick={(e) => e.stopPropagation()}>
      {from ? (
        <div className="playtest-lang playtest-from" role="group" aria-label="从哪里开始的">
          <span title="这次试玩不会算进探索进度">从「{from.label}」开始</span>
          <button type="button" onClick={from.onAgain}>
            重来
          </button>
          <button type="button" onClick={from.onBack}>
            回章节路线
          </button>
        </div>
      ) : null}
      {multi ? (
        <div className="playtest-lang" role="group" aria-label="试玩语言">
          {(["zh", "en"] as const)
            .filter((l) => api.languages.some((c) => c === l || c.startsWith(`${l}-`)))
            .map((l) => (
              <button key={l} type="button" aria-pressed={api.locale === l} onClick={() => api.setLocale(l)}>
                {l === "zh" ? "中文" : "English"}
              </button>
            ))}
        </div>
      ) : null}
      {multi && api.offersDubbing && api.contentLang !== bundle.languages?.source ? (
        <div className="playtest-lang" role="group" aria-label="配音语言">
          {(["follow", "original"] as const).map((d) => (
            <button key={d} type="button" aria-pressed={api.dubbing === d} title={d === "follow" ? "播这种语言的配音，没配的句子不播" : "播原文配音，字幕是译文"} onClick={() => api.setDubbing(d)}>
              {d === "follow" ? "跟随语言配音" : "原声"}
            </button>
          ))}
        </div>
      ) : null}
      <PlaytestVarsPanel bundle={bundle} api={api} />
    </div>
  );
}

export function PlaytestVarsPanel({ bundle, api }: { bundle: PlayBundle; api: PlayerDebugApi }) {
  const [open, setOpen] = useState(false);
  const { state, setVar } = api;
  if (!state || bundle.variables.length === 0) return null;
  const entity = new Map(bundle.codex.map((e) => [e.id, e.name]));
  const shot = state.position?.shot ?? state.endingShot;

  return (
    <div className={`playtest-vars ${open ? "open" : ""}`} onClick={(e) => e.stopPropagation()}>
      <button type="button" className="playtest-vars-toggle" onClick={() => setOpen((o) => !o)} aria-expanded={open}>
        {open ? "收起变量" : "变量"}
      </button>
      {open && (
        <div className="playtest-vars-body">
          <p className="playtest-vars-where">
            {shot ? `${bundle.shots[shot]?.title ?? shot}${state.position ? ` · 第 ${state.position.beatIndex + 1} 拍` : ""}` : "选角中"}
          </p>
          <ul>
            {bundle.variables.map((v) => {
              const key = varKeyOf(v.entity, v.key);
              const label = v.entity ? `${entity.get(v.entity) ?? v.entity}.${v.key}` : v.key;
              const value = state.vars[key];
              const changed = value !== v.initial;
              return (
                <li key={key} className={changed ? "changed" : ""} title={v.description}>
                  <span className="playtest-vars-name">{label}</span>
                  <VarInput
                    type={v.type}
                    value={value}
                    min={v.min}
                    max={v.max}
                    onChange={(next) => setVar(key, next)}
                  />
                </li>
              );
            })}
          </ul>
          <p className="playtest-vars-hint">改值只影响这次试玩，不改作品。</p>
        </div>
      )}
    </div>
  );
}

function VarInput({
  type,
  value,
  min,
  max,
  onChange,
}: {
  type: "number" | "boolean" | "string";
  value: VarValue | undefined;
  min?: number;
  max?: number;
  onChange: (v: VarValue) => void;
}) {
  const [draft, setDraft] = useState<string | null>(null);
  if (type === "boolean")
    return <input type="checkbox" checked={value === true} onChange={(e) => onChange(e.target.checked)} />;
  const shown = draft ?? (value === undefined ? "" : String(value));
  const commit = () => {
    if (draft === null) return;
    if (type === "number") {
      const n = Number(draft);
      if (draft.trim() !== "" && Number.isFinite(n)) {
        let out = n;
        if (min !== undefined) out = Math.max(min, out);
        if (max !== undefined) out = Math.min(max, out);
        onChange(out);
      }
    } else onChange(draft);
    setDraft(null);
  };
  return (
    <input
      type={type === "number" ? "number" : "text"}
      value={shown}
      min={min}
      max={max}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => {
        e.stopPropagation();
        if (e.key === "Enter") commit();
        if (e.key === "Escape") setDraft(null);
      }}
    />
  );
}

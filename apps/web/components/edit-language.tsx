"use client";
/**
 * 就地编辑的「编辑语言」(ADR-074 第 6 期):分镜工作台、人物与场景的页头切到一种译文语言后,
 * 玩家看得到的文字在原位置换成这种语言的译文行(与翻译页同一个编辑行),结构类字段只读。
 * 选的语言按作品记在本标签页(sessionStorage):换一幕、换一个人物还是这种语言,新开标签页回到原文。
 */
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import type { LocalizationUnitView, ProjectDetail } from "@actiwave/api";
import { langName, voiceBlock } from "@/lib/localization";
import type { TranslationDesk } from "@/lib/translation-desk";
import { UnitRow } from "./translation-unit-row";

const storeKey = (projectId: string) => `actiwave.editLang.${projectId}`;

export interface EditLang {
  source: string;
  /** 作品加了的译文语言 */
  targets: string[];
  /** 正在编辑的译文语言;null = 原文 */
  lang: string | null;
  setLang: (lang: string | null) => void;
}

export function useEditLang(projectId: string, languages: ProjectDetail["languages"] | undefined): EditLang {
  const source = languages?.source ?? "zh";
  const targets = useMemo(() => (languages?.targets ?? []).map((t) => t.lang), [languages]);
  const [picked, setPicked] = useState<string | null>(null);
  // 存储只在浏览器里读,避免服务端渲染与首屏不一致
  useEffect(() => {
    try {
      setPicked(sessionStorage.getItem(storeKey(projectId)));
    } catch {
      setPicked(null);
    }
  }, [projectId]);
  const setLang = useCallback(
    (lang: string | null) => {
      setPicked(lang);
      try {
        if (lang) sessionStorage.setItem(storeKey(projectId), lang);
        else sessionStorage.removeItem(storeKey(projectId));
      } catch {
        // 存不下就只在本页有效
      }
    },
    [projectId],
  );
  return { source, targets, lang: picked && targets.includes(picked) ? picked : null, setLang };
}

/** 页头的「编辑语言」分段控件;作品没加别的语言时不显示。blocked = 不能切到译文的原因(如草稿没存) */
export function EditLangSwitch({ edit, blocked }: { edit: EditLang; blocked?: string | null }) {
  if (!edit.targets.length) return null;
  const options: Array<string | null> = [null, ...edit.targets];
  return (
    <div className="edit-lang">
      <span className="edit-lang-label">编辑语言</span>
      <div className="canvas-view-switch" role="group" aria-label="编辑语言">
        {options.map((l) => {
          const on = l === edit.lang;
          const disabled = l !== null && !on && Boolean(blocked);
          return (
            <button
              key={l ?? "source"}
              type="button"
              className={on ? "active" : ""}
              aria-pressed={on}
              disabled={disabled}
              title={disabled ? (blocked ?? undefined) : l ? `在原位置改${langName(l)}译文，结构类字段只读` : "改原文与结构"}
              onClick={() => edit.setLang(l)}
            >
              {l ? langName(l) : `${langName(edit.source)}（原文）`}
            </button>
          );
        })}
      </div>
    </div>
  );
}

/** 读译文时的状态行:读取中、读不到、存译文或 AI 重译的提示 */
export function DeskStatus({ desk }: { desk: TranslationDesk }) {
  if (desk.isLoading) return <p className="graph-panel-hint tr-status">正在读{langName(desk.lang)}译文…</p>;
  if (desk.error) return <p className="form-error tr-status">{desk.error.message || "读不到译文"}</p>;
  if (!desk.notice) return null;
  return (
    <p className={desk.notice.error ? "form-error tr-status" : "frame-wall-notice tr-status"} role="status">
      {desk.notice.text}
      <button type="button" className="row-action" onClick={() => desk.setNotice(null)}>
        知道了
      </button>
    </p>
  );
}

/**
 * 一组条目的译文行(与翻译页同一个编辑行);窄处自动改成上下排(容器查询)。
 * ⌘/Ctrl+Enter 保存并跳到这一组的下一条
 */
export function TranslationRows({ desk, units, empty = null }: { desk: TranslationDesk; units: readonly LocalizationUnitView[]; empty?: ReactNode }) {
  const box = useRef<HTMLDivElement | null>(null);
  const order = useRef<string[]>([]);
  order.current = units.map((u) => u.key);
  const focusNext = useCallback((from: string) => {
    const next = order.current[order.current.indexOf(from) + 1];
    if (!next) return;
    const el = box.current?.querySelector<HTMLTextAreaElement>(`[data-key="${CSS.escape(next)}"] textarea`);
    el?.focus();
    el?.scrollIntoView({ block: "nearest", behavior: "smooth" });
  }, []);
  if (!units.length) return <>{empty}</>;
  const view = desk.view;
  return (
    <div className="tr-inplace" ref={box}>
      {units.map((u) => (
        <UnitRow
          key={u.key}
          unit={u}
          lang={desk.lang}
          mentions={desk.mentions}
          busy={desk.busy}
          aiBusy={desk.aiKeys.has(u.key)}
          onSave={desk.save}
          onAi={desk.retranslate}
          onNext={focusNext}
          voiceBlock={u.speaker && view ? voiceBlock(u, view) : null}
          voiceBusy={desk.voiceKeys.has(u.key)}
          onVoice={desk.voiceOne}
          onPlay={desk.play}
        />
      ))}
    </div>
  );
}

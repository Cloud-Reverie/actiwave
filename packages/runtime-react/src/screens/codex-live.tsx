"use client";
import { createContext, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import type { CodexAnnouncement, CodexMatch, PlayEntity } from "@actiwave/runtime-core";
import { useStrings } from "../i18n";
import { useIsPreview } from "../layout";
import { useS } from "../styles-context";
import { prefersReducedMotion } from "./ambience";
import { NewBadge } from "./badge";
import { PlayerButton, PlayerPlate } from "./button";
import { PlayerPanel } from "./panel";
import { CloseGlyph } from "./pack-art";
import { afterPaint } from "./stage";
import { scriptLang } from "../styles/tracking";

/**
 * 出场与收录（ADR-063 D2，播放器皮肤 C2b）：
 * - 字幕、旁白、选择卡提问里的图鉴实体高亮，点开图鉴小卡（游戏暂停，关掉继续）；
 * - 人物第一次在场时左下亮出场卡，约 3 秒淡出，不暂停；
 * - 物品第一次在场、词条第一次出现时右上提示，排队一条一条出。
 * 发布包没有图鉴条目时播放器不提供 CodexLiveContext，字幕原样输出（与改版前零差异）。
 */
export interface CodexLive {
  match: (text: string) => CodexMatch[];
  open: (entityId: string) => void;
}

export const CodexLiveContext = createContext<CodexLive | null>(null);

/** 把文字里提到的图鉴实体换成可点的高亮；没有图鉴时原样输出 */
export function HighlightText({ text }: { text: string }) {
  const live = useContext(CodexLiveContext);
  const s = useS();
  const matches = live && text ? live.match(text) : [];
  if (!live || matches.length === 0) return <>{text}</>;
  const out: ReactNode[] = [];
  let at = 0;
  matches.forEach((m, i) => {
    if (m.start > at) out.push(text.slice(at, m.start));
    out.push(
      <button
        key={i}
        type="button"
        data-codex-mark={m.entity}
        style={s.codexHighlight}
        onClick={(e) => {
          // 字幕框的点击会冒泡到画面层（点击继续），这里拦下
          e.stopPropagation();
          live.open(m.entity);
        }}
      >
        {text.slice(m.start, m.end)}
      </button>,
    );
    at = m.end;
  });
  if (at < text.length) out.push(text.slice(at));
  return <>{out}</>;
}

/** 出场卡队列里的一项：key 区分同一人物的多次出场；title 是人名题卡（C6）这一刻的头衔，缺省用图鉴头衔 */
export interface IntroItem {
  key: string;
  entity: PlayEntity;
  title?: string;
}

/** 出场卡停留时长与淡出时长（毫秒） */
export const INTRO_HOLD_MS = 3000;
export const TOAST_HOLD_MS = 2400;
const FADE_MS = 360;

type Phase = "enter" | "shown" | "leave";

/** 一张卡的生命周期：入场 → 停留 → 淡出 → onDone；游戏暂停（设置、小卡、图鉴开着）时不计时 */
function usePhase(holdMs: number, halted: boolean, onDone: () => void): { phase: Phase; reduce: boolean } {
  const [phase, setPhase] = useState<Phase>("enter");
  const reduce = useMemo(prefersReducedMotion, []);
  const done = useRef(onDone);
  done.current = onDone;
  useEffect(() => {
    if (halted) return;
    if (phase === "enter") {
      let cancelled = false;
      afterPaint(() => !cancelled && setPhase("shown"));
      return () => {
        cancelled = true;
      };
    }
    if (phase === "shown") {
      const id = setTimeout(() => setPhase("leave"), holdMs);
      return () => clearTimeout(id);
    }
    const id = setTimeout(() => done.current(), reduce ? 0 : FADE_MS);
    return () => clearTimeout(id);
  }, [phase, halted, holdMs, reduce]);
  return { phase, reduce };
}

function motion(phase: Phase, reduce: boolean, from: string) {
  if (reduce) return { opacity: phase === "leave" ? 0 : 1 };
  const on = phase === "shown";
  return { opacity: on ? 1 : 0, transform: phase === "enter" ? from : "none", transition: `opacity ${FADE_MS}ms ease, transform ${FADE_MS}ms ease` };
}

/** 人物出场卡：头像、头衔、名牌（随按钮外形）、一句介绍；人名题卡（C6）同一张卡，头衔可换成这一刻的 */
function IntroCard({ entity, title, halted, onDone }: { entity: PlayEntity; title?: string; halted: boolean; onDone: () => void }) {
  const s = useS();
  const { phase, reduce } = usePhase(INTRO_HOLD_MS, halted, onDone);
  const p = entity.player;
  const shownTitle = title || p?.title;
  return (
    <div style={{ ...s.introDock, ...motion(phase, reduce, "translateX(-18px)") }} role="status" aria-live="polite" data-codex-intro={entity.id}>
      <PlayerPanel variant="card" style={s.introPanel} glassStyle={s.introGlass} bodyStyle={s.introBody}>
        {(ps) => (
          <>
            {entity.portraitUrl ? <img src={entity.portraitUrl} alt="" style={ps.introAvatar} /> : null}
            <div style={ps.introText}>
              {shownTitle ? <span style={ps.introTitle} lang={scriptLang(shownTitle)}>{shownTitle}</span> : null}
              <PlayerPlate roundedStyle={ps.introName!} shapedStyle={ps.introPlate!} lang={scriptLang(entity.name)}>
                {entity.name}
              </PlayerPlate>
              {p?.intro ? <p style={ps.introLine}>{p.intro}</p> : null}
            </div>
          </>
        )}
      </PlayerPanel>
    </div>
  );
}

/** 物品「已出现」、词条「已收录」：按钮外形的提示牌，带条目小图或新内容角标 */
function Toast({ item, halted, onDone }: { item: CodexAnnouncement; halted: boolean; onDone: () => void }) {
  const s = useS();
  const t = useStrings();
  const { phase, reduce } = usePhase(TOAST_HOLD_MS, halted, onDone);
  const template = item.kind === "appear" ? t.codexAppeared : t.codexTermAdded;
  const parts = template.split(/(\{name\}|\{label\})/).map((part, i) =>
    part === "{name}" ? (
      <span key={i} style={s.toastName} lang={scriptLang(item.entity.name)}>
        {item.entity.name}
      </span>
    ) : part === "{label}" ? (
      t.codexTermLabel
    ) : (
      part
    ),
  );
  return (
    <div style={{ ...s.toastDock, ...motion(phase, reduce, "translateY(-10px)") }} role="status" aria-live="polite" data-codex-toast={item.entity.id}>
      <PlayerPlate roundedStyle={s.toastRounded!} shapedStyle={s.toastPlate!}>
        {item.entity.portraitUrl ? <img src={item.entity.portraitUrl} alt="" style={s.toastThumb} /> : <NewBadge size={16} />}
        <span>{parts}</span>
      </PlayerPlate>
    </div>
  );
}

/** 出场卡与提示各一条队列，一次只显示队首 */
export function CodexAnnouncer({
  intros,
  toasts,
  halted,
  onIntroDone,
  onToastDone,
}: {
  intros: IntroItem[];
  toasts: CodexAnnouncement[];
  halted: boolean;
  onIntroDone: () => void;
  onToastDone: () => void;
}) {
  const intro = intros[0];
  const toast = toasts[0];
  return (
    <>
      {intro ? <IntroCard key={intro.key} entity={intro.entity} title={intro.title} halted={halted} onDone={onIntroDone} /> : null}
      {toast ? <Toast key={toast.entity.id} item={toast} halted={halted} onDone={onToastDone} /> : null}
    </>
  );
}

/** 图鉴小卡：图、头衔、名字、一句介绍、「在图鉴中查看」。Esc、点卡外、关闭按钮都能关 */
export function CodexPeek({ entity, onClose, onOpenCodex }: { entity: PlayEntity; onClose: () => void; onOpenCodex: () => void }) {
  const s = useS();
  const t = useStrings();
  const panel = useRef<HTMLElement | null>(null);
  const preview = useIsPreview();
  useEffect(() => {
    if (preview) return;
    panel.current?.querySelector<HTMLElement>("[data-codex-view]")?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.stopPropagation();
      onClose();
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [preview, onClose]);
  const p = entity.player;
  return (
    <div
      style={s.peekOverlay}
      onClick={(e) => {
        e.stopPropagation();
        onClose();
      }}
    >
      <PlayerPanel ref={panel} role="dialog" aria-modal="true" aria-label={entity.name} style={s.peekPanel} glassStyle={s.settingsGlass} bodyStyle={s.peekBody} onClick={(e) => e.stopPropagation()}>
        {(ps) => (
          <>
            <button type="button" style={ps.peekClose} aria-label={t.close} title={t.close} onClick={onClose}>
              <CloseGlyph />
            </button>
            <div style={ps.peekRow}>
              {entity.portraitUrl ? <img src={entity.portraitUrl} alt="" style={ps.peekImg} /> : null}
              <div style={ps.peekText}>
                {p?.title ? <span style={ps.introTitle} lang={scriptLang(p.title)}>{p.title}</span> : null}
                <h3 style={ps.peekName} lang={scriptLang(entity.name)}>{entity.name}</h3>
                {p?.intro ? <p style={ps.peekIntro}>{p.intro}</p> : null}
              </div>
            </div>
            <div style={ps.peekActions}>
              <PlayerButton state="primary" data-codex-view="" roundedStyle={{ ...ps.menuBtn, ...ps.primaryBtn, ...ps.peekBtn }} shapedStyle={ps.peekBtn!} onClick={onOpenCodex}>
                {t.codexView}
              </PlayerButton>
            </div>
          </>
        )}
      </PlayerPanel>
    </div>
  );
}

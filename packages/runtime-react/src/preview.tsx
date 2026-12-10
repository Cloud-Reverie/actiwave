"use client";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import type { EngineCommand, PlayBundle } from "@actiwave/runtime-core";
import { DEFAULT_PREFS } from "./prefs";
import { Choices } from "./screens/choices";
import { EndScreen } from "./screens/end";
import { SettingsScreen } from "./screens/settings";
import { Subtitle } from "./screens/subtitle";
import { LocaleContext, stringsFor, useStrings, type PlayerLocale } from "./i18n";
import { LayoutContext } from "./layout";
import { PlayerKitContext, useResolvedKit } from "./screens/registry";
import { TitleScreen } from "./screens/title";
import { SkinContext, StylesContext, usePlayerSkinInfo, usePlayerStyles, useS } from "./styles-context";
import { SYSTEM_STYLES, TrackingRules, type Styles } from "./styles";

// ---------- 标题画面预览(发布页「玩家看到的标题画面」) ----------

export interface PlayerTitlePreviewProps {
  meta: PlayBundle["meta"];
  /** 作品主题;null/缺省 = 经典播放器 */
  theme?: PlayBundle["theme"] | null;
  locale?: PlayerLocale;
  branding?: ReactNode;
  className?: string;
}

/** 预览按 1280×720 渲染后等比缩放到容器宽度,与玩家在桌面上看到的一致;不可交互 */
const PREVIEW_W = 1280;
const PREVIEW_H = 720;

export function PlayerTitlePreview({ meta, theme, locale, branding, className }: PlayerTitlePreviewProps) {
  return (
    <PreviewFrame theme={theme} locale={locale} className={className}>
      <TitleScreen meta={meta} hasSave={false} onStart={noop} onLoad={noop} onExit={noop} />
      {branding ? (
        <div style={SYSTEM_STYLES.branding}>
          <div style={theme?.mode === "light" ? SYSTEM_STYLES.brandingPlate : undefined}>{branding}</div>
        </div>
      ) : null}
    </PreviewFrame>
  );
}

/** 1280×720 的不可交互画布：与播放器相同的上下文（文案、版式、样式、版式取值、皮肤），按容器宽度等比缩放 */
function PreviewFrame({ theme, locale, className, children }: { theme?: PlayBundle["theme"] | null; locale?: PlayerLocale; className?: string; children: ReactNode }) {
  const t = useMemo(() => stringsFor(locale), [locale]);
  const base = usePlayerStyles(theme ?? undefined, false);
  const kit = useResolvedKit(theme);
  const skinInfo = usePlayerSkinInfo(theme ?? undefined);
  // vw 按真实视口计算，预览画布是固定 1280 宽，换成等价像素
  const s = useMemo<Styles>(() => ({ ...base, titlePanel: { ...base.titlePanel, maxWidth: PREVIEW_W * 0.8 } }), [base]);
  const box = useRef<HTMLDivElement | null>(null);
  const [scale, setScale] = useState(0.4);
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const update = () => setScale(el.clientWidth / PREVIEW_W || 0.4);
    update();
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const layout = useMemo(() => ({ compact: false, portraitPhone: false, preview: true }), []);
  return (
    <div ref={box} className={className} style={{ position: "relative", aspectRatio: `${PREVIEW_W} / ${PREVIEW_H}`, overflow: "hidden" }} aria-hidden>
      <LocaleContext.Provider value={t}>
        <LayoutContext.Provider value={layout}>
          <StylesContext.Provider value={s}>
            <PlayerKitContext.Provider value={kit}>
              <SkinContext.Provider value={skinInfo}>
                <div
                  inert
                  data-aw-root=""
                  lang={t.lang}
                  style={{ ...s.root, position: "absolute", inset: "auto", left: 0, top: 0, width: PREVIEW_W, height: PREVIEW_H, transform: `scale(${scale})`, transformOrigin: "0 0", zIndex: 0, pointerEvents: "none" }}
                >
                  <TrackingRules />
                  {children}
                </div>
              </SkinContext.Provider>
            </PlayerKitContext.Provider>
          </StylesContext.Provider>
        </LayoutContext.Provider>
      </LocaleContext.Provider>
    </div>
  );
}

const noop = () => undefined;

// ---------- 玩家视图预览(样式面板「播放器」,A11) ----------

/** 预览的页面 */
export type PlayerPreviewScreen = "title" | "game" | "choices" | "ending" | "settings";

/** 预览用的作品片段：样式面板从本作草稿里取（第一拍的旁白与对白、第一张选择卡、一个结局），缺的用示例文字 */
export interface PlayerPreviewSample {
  /** 「继续」上方的存档位置（一幕的标题） */
  sceneTitle?: string;
  narration?: string;
  dialogue?: { speaker: string; text: string }[];
  question?: string;
  options?: string[];
  endingTitle?: string;
  endingSummary?: string;
  bgUrl?: string;
}

const SAMPLE: Record<PlayerLocale, Required<Omit<PlayerPreviewSample, "bgUrl">>> = {
  zh: {
    sceneTitle: "灯楼夜话",
    narration: "夜色压下来，灯火一盏接一盏亮起。",
    dialogue: [{ speaker: "她", text: "信是我写的。你要不要跟我走？" }],
    question: "要不要跟上去？",
    options: ["悄悄跟上去", "回去报信", "当众喝破"],
    endingTitle: "灯火可亲",
    endingSummary: "你留在了灯楼上，和他一起看完了这一夜的灯。",
  },
  en: {
    sceneTitle: "Night at the Tower",
    narration: "Night settles in as the lanterns light up one by one.",
    dialogue: [{ speaker: "She", text: "I wrote the letter. Will you come with me?" }],
    question: "Follow her?",
    options: ["Follow quietly", "Go back and report", "Call her out"],
    endingTitle: "Lantern Light",
    endingSummary: "You stayed on the tower and watched the lanterns until dawn.",
  },
};

export interface PlayerScreenPreviewProps {
  screen: PlayerPreviewScreen;
  meta: PlayBundle["meta"];
  /** 作品主题;null/缺省 = 经典播放器 */
  theme?: PlayBundle["theme"] | null;
  sample?: PlayerPreviewSample;
  locale?: PlayerLocale;
  className?: string;
}

/**
 * 用本作的主题与草稿片段渲染播放器的某一页（主菜单、游戏内、选择、结局、设置），与玩家在桌面上看到的一致；不可交互。
 * 版式按主题解析（与发布时相同的就绪闸门），所以样式面板里改了版式立刻能看到。
 */
export function PlayerScreenPreview({ screen, meta, theme, sample, locale = "zh", className }: PlayerScreenPreviewProps) {
  return (
    <PreviewFrame theme={theme} locale={locale} className={className}>
      <PreviewPage screen={screen} meta={meta} sample={sample} locale={locale} />
    </PreviewFrame>
  );
}

const filled = (v: unknown) => v !== undefined && v !== "" && !(Array.isArray(v) && v.length === 0);

function PreviewPage({ screen, meta, sample, locale }: Pick<PlayerScreenPreviewProps, "screen" | "meta" | "sample"> & { locale: PlayerLocale }) {
  const s = useS();
  const t = useStrings();
  const d = { ...SAMPLE[locale], ...Object.fromEntries(Object.entries(sample ?? {}).filter(([, v]) => filled(v))) } as Required<PlayerPreviewSample>;
  const stage = d.bgUrl ? <img src={d.bgUrl} alt="" style={s.bg} /> : <div style={s.bgFallback} />;
  if (screen === "title") {
    return (
      <TitleScreen
        meta={meta}
        hasSave
        resume={{ shot: d.sceneTitle }}
        onStart={noop}
        onLoad={noop}
        onGallery={noop}
        onSettings={noop}
        onExit={noop}
        hasNew
        storylineCount={2}
        exploration={{ percent: 46, shotsVisited: 6, shotsTotal: 13, endingsReached: 1, endingsTotal: 3, linesWalked: 1, linesTotal: 2 }}
      />
    );
  }
  if (screen === "game") {
    const beat = { type: "RENDER_BEAT", shot: "preview", beatIndex: 0, sprites: [], narration: d.narration, dialogue: d.dialogue } as unknown as Extract<EngineCommand, { type: "RENDER_BEAT" }>;
    return (
      <div style={s.layer}>
        {stage}
        <Subtitle cmd={beat} />
      </div>
    );
  }
  if (screen === "choices") {
    const last = d.options.length >= 3 ? d.options.length - 1 : -1;
    const options = d.options.slice(0, 4).map((label, i) => ({ id: `o${i}`, label, ...(i === last ? { locked: true, hint: t.needsCondition } : {}) }));
    const cmd = { type: "SHOW_CHOICES", shot: "preview", cardId: "preview", narration: d.question, options } as unknown as Extract<EngineCommand, { type: "SHOW_CHOICES" }>;
    return (
      <div style={s.layer}>
        {stage}
        <Choices cmd={cmd} onSelect={noop} />
      </div>
    );
  }
  if (screen === "ending") {
    return (
      <div style={s.layer}>
        {stage}
        <EndScreen
          cmd={{ type: "END", endingShot: "e1", title: d.endingTitle } as Extract<EngineCommand, { type: "END" }>}
          onRestart={noop}
          onGallery={noop}
          onExit={noop}
          onReplayChoice={noop}
          summary={d.endingSummary}
          endings={[
            { shot: "e0", reached: true },
            { shot: "e1", reached: false },
            { shot: "e2", reached: false },
          ]}
        />
      </div>
    );
  }
  return (
    <div style={s.layer}>
      {stage}
      <SettingsScreen prefs={DEFAULT_PREFS} locale={locale} onChange={noop} onClose={noop} />
    </div>
  );
}

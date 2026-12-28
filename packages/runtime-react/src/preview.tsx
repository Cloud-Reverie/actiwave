"use client";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import type { EngineCommand, PlayBundle, RouteCommand } from "@actiwave/runtime-core";
import { galleryPanorama } from "@actiwave/theme";
import { DEFAULT_PREFS } from "./prefs";
import { Choices } from "./screens/choices";
import { EndScreen } from "./screens/end";
import { MAP_MARGIN, MAP_MARGIN_COMPACT, mapPlane, type Box } from "./route-map";
import { RouteCards } from "./screens/route";
import { useRouteChart } from "./screens/route-chart";
import { RouteMapScreen, type RouteLinkSample } from "./screens/route-map";
import type { RouteScreenProps } from "./screens/route-parts";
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

/** 预览按玩家那边的画面大小渲染后等比缩放到容器宽度，与玩家看到的一致；手机横屏用紧凑排版 */
const FRAMES = { desktop: { width: 1280, height: 720, compact: false }, phone: { width: 844, height: 390, compact: true } } as const;
export type PreviewDevice = keyof typeof FRAMES;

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

/** 样式里的 vw / vh 按真实视口计算，预览画布大小是固定的，换成等价像素 */
function inFrame(styles: Styles, frame: { width: number; height: number }): Styles {
  const px = (v: string) => v.replace(/(\d*\.?\d+)v([wh])\b/g, (_, n: string, side: string) => `${Math.round(Number(n) * (side === "w" ? frame.width : frame.height)) / 100}px`);
  return Object.fromEntries(Object.entries(styles).map(([k, style]) => [k, Object.fromEntries(Object.entries(style).map(([p, v]) => [p, typeof v === "string" ? px(v) : v]))])) as Styles;
}

interface PreviewFrameProps {
  theme?: PlayBundle["theme"] | null;
  /** 主题自带的位图（发布包里的那份皮肤快照）；没有时画矢量的样子 */
  skin?: unknown;
  locale?: PlayerLocale;
  className?: string;
  device?: PreviewDevice;
  /** 可以点：动画、快捷键与玩家那边一样 */
  live?: boolean;
  /** 盖在画面上、不跟着缩放的一层 */
  over?: (scale: number) => ReactNode;
  children: ReactNode;
}

/** 固定大小的画布：与播放器相同的上下文（文案、版式、样式、版式取值、皮肤），按容器宽度等比缩放 */
function PreviewFrame({ theme, skin, locale, className, device = "desktop", live = false, over, children }: PreviewFrameProps) {
  const frame = FRAMES[device];
  const t = useMemo(() => stringsFor(locale), [locale]);
  const base = usePlayerStyles(theme ?? undefined, frame.compact);
  const kit = useResolvedKit(theme);
  const skinInfo = usePlayerSkinInfo(theme ?? undefined, undefined, skin);
  const s = useMemo(() => inFrame(base, frame), [base, frame]);
  const box = useRef<HTMLDivElement | null>(null);
  const [scale, setScale] = useState(0.4);
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const update = () => setScale(el.clientWidth / frame.width || 0.4);
    update();
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  }, [frame]);
  const layout = useMemo(() => ({ compact: frame.compact, portraitPhone: false, preview: !live }), [frame, live]);
  return (
    <div ref={box} className={className} style={{ position: "relative", aspectRatio: `${frame.width} / ${frame.height}`, overflow: "hidden" }} aria-hidden={live || over ? undefined : true}>
      <LocaleContext.Provider value={t}>
        <LayoutContext.Provider value={layout}>
          <StylesContext.Provider value={s}>
            <PlayerKitContext.Provider value={kit}>
              <SkinContext.Provider value={skinInfo}>
                <div
                  inert={!live}
                  data-aw-root=""
                  lang={t.lang}
                  style={{ ...s.root, position: "absolute", inset: "auto", left: 0, top: 0, width: frame.width, height: frame.height, transform: `scale(${scale})`, transformOrigin: "0 0", zIndex: 0, pointerEvents: live ? undefined : "none" }}
                >
                  <TrackingRules />
                  {children}
                </div>
                {over?.(scale)}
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
        <Subtitle cmd={beat} line={0} />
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

// ---------- 选路页预览(创作端「选路页样式」,ADR-097) ----------

export interface RoutePagePreviewProps extends Pick<PreviewFrameProps, "theme" | "skin" | "locale" | "className" | "device" | "live"> {
  cmd: RouteCommand;
  /** 摆地点时：每一条线都画出来 */
  links?: RouteLinkSample[];
  /** 卡片式的页面背景：这条线的画卷背景；缺省用纹样包的全景 */
  backdropUrl?: string;
  onPick?: (chapter: string) => void;
  /** 盖在地图上面的东西（地点和弯折点的把手），plane 是底图在预览里占的位置；玩家看到的是卡片时不画 */
  children?: (plane: Box) => ReactNode;
}

/** 玩家选下一章时看到的页面，与玩家那边同一套画法 */
export function RoutePagePreview({ cmd, links, backdropUrl, onPick = noop, children, skin, ...frame }: RoutePagePreviewProps) {
  return (
    <PreviewFrame {...frame} skin={skin} over={children && ((scale) => <OverChart cmd={cmd} device={frame.device} scale={scale}>{children}</OverChart>)}>
      <RoutePage cmd={cmd} links={links} onPick={onPick} onGallery={noop} onSettings={noop} onMenu={noop} backdropUrl={galleryPanorama({ landscape: backdropUrl }, skin, false)} />
    </PreviewFrame>
  );
}

function RoutePage({ links, ...props }: RouteScreenProps & { links?: RouteLinkSample[] }) {
  const chart = useRouteChart(props.cmd.map);
  return chart ? <RouteMapScreen {...props} chart={chart} links={links} /> : <RouteCards {...props} />;
}

function OverChart({ cmd, device = "desktop", scale, children }: { cmd: RouteCommand; device?: PreviewDevice; scale: number; children: (plane: Box) => ReactNode }) {
  const chart = useRouteChart(cmd.map);
  if (!chart) return null;
  const spots = cmd.stops.flatMap((x) => (x.spot ? [x.spot] : []));
  const plane = mapPlane(FRAMES[device], spots, FRAMES[device].compact ? MAP_MARGIN_COMPACT : MAP_MARGIN);
  return children({ left: plane.left * scale, top: plane.top * scale, width: plane.width * scale, height: plane.height * scale });
}

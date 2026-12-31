"use client";
import { createContext, useCallback, useContext, useId, useMemo, useRef, useState, type CSSProperties, type ReactNode } from "react";
import type { PlayBundle } from "@actiwave/runtime-core";
import type { PlayerGraphics } from "@actiwave/theme";
import type { Exploration } from "../exploration";
import { fill, useStrings } from "../i18n";
import { useLayout } from "../layout";
import { SYSTEM_STYLES } from "../styles/system";
import { usePackArt, useS, useSkinInfo } from "../styles-context";
import { prefersReducedMotion } from "./ambience";
import { NewBadge } from "./badge";
import { PlayerButton, useIsoLayoutEffect } from "./button";
import { PlayerPanel } from "./panel";
import { useScreenLayout, type LayoutRegistry } from "./registry";
import { nineSlice } from "./nine-slice";
import { Content, scriptLang } from "../styles/tracking";

/** 标题画面的数据（所有版式共用） */
export interface TitleScreenProps {
  meta: PlayBundle["meta"];
  hasSave: boolean;
  onStart: () => void;
  onLoad: () => void;
  onGallery?: () => void;
  onExit?: () => void;
  /** 探索度（menu / poster 显示；panel 不用） */
  exploration?: Exploration;
  /** 剧情线数（作品信息行） */
  storylineCount?: number;
  /** 存档停在哪（「继续」上方一行） */
  resume?: { storyline?: string; shot?: string } | null;
  /** 回廊里有还没看过的新结局：入口显示新内容角标 */
  hasNew?: boolean;
  /** 打开设置（A8） */
  onSettings?: () => void;
  /** 打开图鉴（ADR-063）：作品有图鉴条目时才传，三种版式都显示入口 */
  onCodex?: () => void;
  /** 图鉴已收录数与条目总数 */
  codexCount?: { collected: number; total: number };
  /** 有新收录、还没看过的条目 */
  codexNew?: boolean;
  /** 平台标识（网页播放页）：左下角归探索度与入口，各版式自己给它留位置 */
  branding?: ReactNode;
}

/**
 * 作品标题（ADR-073）：作品给了标题图（作品名的位图字，透明底）就画图，标题文字留作替代文本；
 * 没给或图加载失败就写文字。图高约 1.3 个字高，宽度不超过所在列，跟文字一样随标题的对齐方式摆放。
 */
function GameTitle({ meta, style }: { meta: TitleScreenProps["meta"]; style: CSSProperties }) {
  const [broken, setBroken] = useState(false);
  const url = meta.titleImageUrl;
  const lang = scriptLang(meta.title);
  const ref = useRef<HTMLHeadingElement>(null);
  const scale = useTitleFit(ref, style.fontSize, meta.title, !url || broken);
  if (!url || broken) {
    return (
      <h1 ref={ref} style={{ ...style, ...scaledFont(style.fontSize, scale) }} lang={lang}>
        {meta.title}
      </h1>
    );
  }
  return (
    <h1 style={{ ...style, lineHeight: 1, textShadow: "none" }} lang={lang}>
      <img
        src={url}
        alt={meta.title}
        draggable={false}
        onError={() => setBroken(true)}
        style={{ display: "inline-block", verticalAlign: "top", height: "1.3em", width: "auto", maxWidth: "100%", objectFit: "contain", filter: "drop-shadow(0 4px 14px rgba(0, 0, 0, .55))" }}
      />
    </h1>
  );
}

/** 文字标题最多占几行:更长的标题(常见于西文作品名)整体缩小字号,不把下面的菜单挤乱(P-127) */
const TITLE_MAX_LINES = 2;

function scaledFont(base: CSSProperties["fontSize"], scale: number): CSSProperties {
  if (scale >= 1 || base === undefined) return {};
  return { fontSize: typeof base === "number" ? base * scale : `calc(${base} * ${scale})` };
}

/**
 * 标题按量出来的行数缩字号(最多缩到一半):放得进 TITLE_MAX_LINES 行时不改样式。
 * 在原字号上量,二分找最大的缩放;窗口变化、网页字体载入后重量。
 */
function useTitleFit(ref: React.RefObject<HTMLElement | null>, base: CSSProperties["fontSize"], text: string, enabled: boolean): number {
  const [scale, setScale] = useState(1);
  useIsoLayoutEffect(() => {
    const el = ref.current;
    if (!enabled || !el || base === undefined) return;
    const lines = () => {
      const cs = getComputedStyle(el);
      const lh = parseFloat(cs.lineHeight) || parseFloat(cs.fontSize) * 1.2;
      return Math.round(el.getBoundingClientRect().height / lh);
    };
    const fit = () => {
      const inline = el.style.fontSize;
      const at = (k: number) => {
        el.style.fontSize = typeof base === "number" ? `${base * k}px` : `calc(${base} * ${k})`;
        return lines();
      };
      let next = 1;
      if (at(1) > TITLE_MAX_LINES) {
        let lo = FIT_MIN;
        let hi = 1;
        for (let i = 0; i < 7; i++) {
          const mid = (lo + hi) / 2;
          if (at(mid) > TITLE_MAX_LINES) hi = mid;
          else lo = mid;
        }
        next = Math.floor(lo * 100) / 100;
      }
      el.style.fontSize = inline;
      setScale((prev) => (prev === next ? prev : next));
    };
    fit();
    const parent = el.parentElement;
    const ro = typeof ResizeObserver === "undefined" || !parent ? null : new ResizeObserver(fit);
    if (ro && parent) ro.observe(parent);
    void document.fonts?.ready.then(fit);
    return () => ro?.disconnect();
  }, [base, text, enabled]);
  return scale;
}

/** panel（现状）：封面 + 半透明面板 + 竖排菜单 */
function PanelTitle({ meta, hasSave, onStart, onLoad, onGallery, onExit, onSettings, onCodex, codexNew, branding }: TitleScreenProps) {
  const s = useS();
  const t = useStrings();
  return (
    <div style={{ ...s.layer, ...s.titleLayer }}>
      <Cover meta={meta} />
      <PlayerPanel style={s.titlePanel} glassStyle={s.titlePanelGlass} bodyStyle={s.titlePanelBody}>
        {(p) => (
          <>
            <GameTitle meta={meta} style={p.gameTitle!} />
            {meta.synopsis ? <p style={p.synopsis}>{meta.synopsis}</p> : null}
            <div style={{ ...p.menu, ...p.titleMenu }}>
              <button type="button" style={{ ...p.menuBtn, ...p.primaryBtn }} onClick={onStart}>
                {t.start}
              </button>
              {hasSave ? (
                <button type="button" style={p.menuBtn} onClick={onLoad}>
                  {t.load}
                </button>
              ) : null}
              {onGallery ? (
                <button type="button" style={p.menuBtn} onClick={onGallery}>
                  {t.gallery}
                </button>
              ) : null}
              {onCodex ? (
                <button type="button" style={p.menuBtn} onClick={onCodex}>
                  {t.codex}
                  {codexNew ? (
                    <span style={{ display: "inline-flex", verticalAlign: "middle", marginLeft: 8 }}>
                      <NewBadge size={12} />
                    </span>
                  ) : null}
                </button>
              ) : null}
              {onSettings ? (
                <button type="button" style={p.menuBtn} onClick={onSettings}>
                  {t.settings}
                </button>
              ) : null}
              {onExit ? (
                <button type="button" style={p.menuBtn} onClick={onExit}>
                  {t.exit}
                </button>
              ) : null}
            </div>
          </>
        )}
      </PlayerPanel>
      {branding ? <div style={SYSTEM_STYLES.branding}>{branding}</div> : null}
    </div>
  );
}

function Cover({ meta, style }: { meta: PlayBundle["meta"]; style?: CSSProperties }) {
  const s = useS();
  if (meta.titleVideoUrl) return <CoverVideo key={meta.titleVideoUrl} meta={meta} url={meta.titleVideoUrl} style={style} />;
  return meta.coverUrl ? <img src={meta.coverUrl} alt={meta.title} style={{ ...s.cover, ...style }} /> : <div style={s.coverFallback} />;
}

/**
 * 标题画面的视频（ADR-102）：静音、循环、铺满，压暗与取景同封面。封面垫在下面，真的播起来才把视频淡入，
 * 载入中、放不了（省电模式、解码失败）时看到的就是封面；系统要求减少动效时只用封面。
 */
function CoverVideo({ meta, url, style }: { meta: PlayBundle["meta"]; url: string; style?: CSSProperties }) {
  const s = useS();
  const [playing, setPlaying] = useState(false);
  const [still] = useState(prefersReducedMotion);
  const frame = { ...s.cover, ...style };
  // 压暗和调色加在外层：视频盖住封面以后，不会透出下面的封面
  const fill: CSSProperties = { position: "absolute", inset: 0, width: "100%", height: "100%", objectFit: frame.objectFit, objectPosition: frame.objectPosition };
  return (
    <>
      {meta.coverUrl ? null : <div style={s.coverFallback} />}
      <div style={frame}>
        {meta.coverUrl ? <img src={meta.coverUrl} alt={meta.title} style={fill} /> : null}
        {still ? null : (
          <video
            ref={(el) => {
              el?.setAttribute("muted", ""); // 同拍视频：Chromium 按 attribute 判定静音自动播放（P-49）
            }}
            src={url}
            aria-hidden="true"
            tabIndex={-1}
            autoPlay
            loop
            muted
            playsInline
            disablePictureInPicture
            preload="auto"
            onPlaying={() => setPlaying(true)}
            onError={() => setPlaying(false)}
            style={{ ...fill, opacity: playing ? 1 : 0, transition: "opacity .6s ease", pointerEvents: "none" }}
          />
        )}
      </div>
    </>
  );
}

// ---------- 平台线性图标（随强调色上色，不属于纹样包） ----------

function Icon({ children, size = 30 }: { children: ReactNode; size?: number }) {
  const { tokens } = useSkinInfo();
  return (
    <svg aria-hidden="true" width={size} height={size} viewBox="0 0 40 40" fill="none" stroke={tokens.hl} strokeWidth={1.6} style={{ flexShrink: 0 }}>
      {children}
    </svg>
  );
}
const ScrollIcon = ({ size }: { size?: number }) => (
  <Icon size={size}>
    <rect x="8" y="10" width="24" height="20" rx="2" />
    <circle cx="8" cy="20" r="3" />
    <circle cx="32" cy="20" r="3" />
    <path d="M13 17h14M13 22h9" />
  </Icon>
);
const EndingIcon = ({ size }: { size?: number }) => (
  <Icon size={size}>
    <circle cx="20" cy="20" r="13" />
    <circle cx="20" cy="20" r="7" />
    <path d="M20 7v-2M20 35v-2M7 20h-2M35 20h-2" />
  </Icon>
);
const CodexIcon = ({ size }: { size?: number }) => (
  <Icon size={size}>
    <path d="M20 11c-3.5-2.6-8-3.2-12-2.2v21c4-1 8.5-.4 12 2.2c3.5-2.6 8-3.2 12-2.2v-21c-4-1-8.5-.4-12 2.2Z" />
    <path d="M20 11v21M12 15h4M24 15h4" />
  </Icon>
);
const SettingsIcon = () => (
  <Icon size={26}>
    <circle cx="20" cy="20" r="17" />
    <circle cx="20" cy="20" r="4.5" />
    <path d="M20 10v3M20 27v3M10 20h3M27 20h3M13 13l2.2 2.2M24.8 24.8l2.2 2.2M13 27l2.2-2.2M24.8 15.2l2.2-2.2" />
  </Icon>
);
const ExitIcon = () => (
  <Icon size={26}>
    <circle cx="20" cy="20" r="17" />
    <path d="M18 13h-5v14h5M21 15l5 5-5 5M26 20h-11" />
  </Icon>
);

/** 作品信息行：剧情线数 · 幕数 · 结局数 */
function metaLine(t: ReturnType<typeof useStrings>, e: Exploration | undefined, lines: number | undefined): string | null {
  if (!e || e.shotsTotal === 0) return null;
  return lines && lines > 1
    ? fill(t.menuMeta, { lines, scenes: e.shotsTotal, endings: e.endingsTotal })
    : fill(t.menuMetaSingle, { scenes: e.shotsTotal, endings: e.endingsTotal });
}

/** 「上次停在 · 剧情线 · 「分镜」」：引号按界面语言，剧情线名与分镜名是作品内容，字距按内容的语言（P-126） */
function ResumeLine({ resume, style }: { resume: TitleScreenProps["resume"]; style: CSSProperties | undefined }) {
  const t = useStrings();
  if (!resume?.shot) return null;
  return (
    <p style={style}>
      {t.resumeAt}
      {resume.storyline ? (
        <>
          {" · "}
          <Content text={resume.storyline} style={style} />
        </>
      ) : null}
      {" · "}
      {t.quoteOpen}
      <Content text={resume.shot} style={style} />
      {t.quoteClose}
    </p>
  );
}

/**
 * 探索度条：进度 + 结局菱形（已达成实心）。
 * 下面一行只写别处没有的数（P-126）：主菜单有「结局收藏」入口时结局数在入口上，这里不重复。
 */
function ExploreBar({ e, endingsEntry }: { e: Exploration; endingsEntry: boolean }) {
  const s = useS();
  const t = useStrings();
  const marks = Math.min(e.endingsTotal, 6);
  return (
    <div style={s.menuExplore}>
      <div style={s.menuExploreHead}>
        <span>{t.explored}</span>
        <span style={s.menuExplorePct}>{e.percent}%</span>
      </div>
      <div style={s.menuBar} role="progressbar" aria-label={t.explored} aria-valuemin={0} aria-valuemax={100} aria-valuenow={e.percent}>
        <div style={{ ...s.menuBarFill, width: `${e.percent}%` }} />
        {Array.from({ length: marks }, (_, i) => (
          <div key={i} style={{ ...(i < e.endingsReached ? s.menuBarMarkOn : s.menuBarMark), left: `calc(${((i + 1) / marks) * 100}% - 7px)` }} />
        ))}
      </div>
      <p style={s.menuExploreText}>
        {[fill(t.exploredScenes, { a: e.shotsVisited, b: e.shotsTotal }), e.linesTotal > 1 ? fill(t.exploredLines, { a: e.linesWalked, b: e.linesTotal }) : null, endingsEntry ? null : fill(t.endingsCount, { a: e.endingsReached, b: e.endingsTotal })]
          .filter(Boolean)
          .join(" · ")}
      </p>
    </div>
  );
}

/** 字号最多缩到原来的一半 */
const FIT_MIN = 0.5;

/**
 * 一组入口共用一个字号缩放（P-126）：组里每个入口量出自己放得下要缩到多少，整组取最小，
 * 入口名长短不一时（英文 Story Gallery 与 Codex、作品自定义的图鉴名）字号仍然一致。
 */
const FitGroupContext = createContext<{ scale: number; report: (id: string, need: number | null) => void } | null>(null);

function FitGroup({ children }: { children: ReactNode }) {
  const [needs, setNeeds] = useState<Record<string, number>>({});
  const report = useCallback((id: string, need: number | null) => {
    setNeeds((prev) => {
      if (need === null) {
        if (!(id in prev)) return prev;
        const rest = { ...prev };
        delete rest[id];
        return rest;
      }
      return prev[id] === need ? prev : { ...prev, [id]: need };
    });
  }, []);
  const scale = Math.min(1, ...Object.values(needs));
  const value = useMemo(() => ({ scale, report }), [scale, report]);
  return <FitGroupContext.Provider value={value}>{children}</FitGroupContext.Provider>;
}

/** 文字本身的宽度（Range 量字形），不受 flex 撑开的盒子影响；环境不支持时退回元素宽度 */
function textWidth(el: HTMLElement): number {
  if (typeof document !== "undefined" && typeof document.createRange === "function") {
    const range = document.createRange();
    range.selectNodeContents(el);
    const w = typeof range.getBoundingClientRect === "function" ? range.getBoundingClientRect().width : 0;
    if (w > 0) return w;
  }
  return el.getBoundingClientRect().width;
}

/**
 * 入口名放不下一行时按比例缩小字号（作品自定义的图鉴名最长 8 个字，C3）；放得下时不改样式。
 * 量的是入口里除名字外各项占掉的宽度，名字的自然宽度按当前缩放折回原字号；`layoutKey` 是入口里会变的内容（名字、角标、计数），
 * 变了就重量（进度异步读入后计数才出现，入口和名字的尺寸都不变，ResizeObserver 不会报）。
 * 在 FitGroup 里时只上报自己的需要，用整组的最小值。
 */
function useFitScale(box: React.RefObject<HTMLElement | null>, name: React.RefObject<HTMLSpanElement | null>, layoutKey: string): number {
  const group = useContext(FitGroupContext);
  const id = useId();
  const [own, setOwn] = useState(1);
  const applied = group ? group.scale : own;
  const appliedRef = useRef(applied);
  appliedRef.current = applied;
  const report = group?.report;
  useIsoLayoutEffect(() => {
    const fit = () => {
      const host = box.current;
      const el = name.current;
      if (!host || !el) return;
      const cs = getComputedStyle(host);
      const kids = [...host.children] as HTMLElement[];
      const others = kids.reduce((sum, k) => (k === el ? sum : sum + k.getBoundingClientRect().width), 0);
      const room = host.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight) - others - (parseFloat(cs.columnGap) || 0) * (kids.length - 1);
      const natural = textWidth(el) / appliedRef.current;
      const need = natural <= room ? 1 : Math.max(FIT_MIN, Math.floor((room / natural) * 100) / 100);
      if (report) report(id, need);
      else setOwn((prev) => (prev === need ? prev : need));
    };
    fit();
    // 入口变宽变窄（窗口尺寸）、名字变宽（网页字体载入后）都重量；缩放后的宽度折回原字号，结果不变就不再更新
    if (typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(fit);
    if (box.current) ro.observe(box.current);
    if (name.current) ro.observe(name.current);
    return () => ro.disconnect();
  }, [layoutKey, report, id]);
  useIsoLayoutEffect(() => () => report?.(id, null), [report, id]);
  return applied;
}

function scaled(style: CSSProperties | undefined, scale: number): CSSProperties | undefined {
  if (scale === 1 || !style) return style;
  const size = style.fontSize;
  return { ...style, fontSize: typeof size === "number" ? size * scale : `calc(${size ?? "1em"} * ${scale})` };
}

function MenuEntry({ icon, label, count, badge, onClick }: { icon: ReactNode; label: string; count?: string; badge?: boolean; onClick: () => void }) {
  const s = useS();
  const [hover, setHover] = useState(false);
  const entry = useRef<HTMLButtonElement | null>(null);
  const name = useRef<HTMLSpanElement | null>(null);
  const scale = useFitScale(entry, name, `${label}|${badge ? 1 : 0}|${count ?? ""}`);
  return (
    <button
      ref={entry}
      type="button"
      style={hover ? s.menuEntryHover : s.menuEntry}
      onClick={onClick}
      onMouseEnter={() => setHover(true)}
      onMouseLeave={() => setHover(false)}
      onFocus={() => setHover(true)}
      onBlur={() => setHover(false)}
    >
      {icon}
      <span ref={name} style={scaled(s.menuEntryLabel, scale)} lang={scriptLang(label)}>
        {label}
      </span>
      {badge ? <NewBadge /> : null}
      {count ? <span style={s.menuEntryCount}>{count}</span> : null}
    </button>
  );
}

/** 主按钮「继续 / 开始游戏」与「重新开始」 */
function ResumeBlock({ hasSave, resume, onStart, onLoad, align, framed }: Pick<TitleScreenProps, "hasSave" | "resume" | "onStart" | "onLoad"> & { align: "end" | "center"; framed?: boolean }) {
  const s = useS();
  const t = useStrings();
  return (
    <div style={{ ...s.menuResume, alignItems: align === "end" ? "flex-end" : "center" }}>
      {hasSave ? <ResumeLine resume={resume} style={s.menuResumeText} /> : null}
      <PlayerButton
        state="primary"
        roundedStyle={{ ...s.menuBtn, ...s.primaryBtn, ...s.menuContinueRounded }}
        shapedStyle={framed ? { ...s.menuContinue, ...s.framedContinue } : s.menuContinue!}
        onClick={hasSave ? onLoad : onStart}
      >
        {hasSave ? t.resume : t.start}
      </PlayerButton>
      {hasSave ? (
        <button type="button" style={s.menuNewGame} onClick={onStart}>
          {t.newGame}
        </button>
      ) : null}
    </div>
  );
}

/** 右上角一排：平台标识（在按钮左边，同一排里排开，不会压住别的内容）、设置、离开 */
function SystemBar({ onExit, onSettings, branding, framed }: Pick<TitleScreenProps, "onExit" | "onSettings" | "branding"> & { framed?: boolean }) {
  const s = useS();
  const t = useStrings();
  const round = useRoundArt();
  if (!onExit && !onSettings && !branding) return null;
  const brand = branding ? <div style={SYSTEM_STYLES.brandingInline}>{branding}</div> : null;
  if (framed && round) {
    return (
      <div style={s.menuSys}>
        {brand}
        {onSettings ? <RoundSysButton bg={round} icon={round.settings} label={t.settings} onClick={onSettings} /> : null}
        {onExit ? <RoundSysButton bg={round} icon={round.quit} label={t.exit} onClick={onExit} /> : null}
      </div>
    );
  }
  const btn = framed ? { ...s.menuSysBtn, ...s.framedSysBtn } : s.menuSysBtn;
  return (
    <div style={s.menuSys}>
      {brand}
      {onSettings ? (
        <button type="button" style={btn} onClick={onSettings}>
          <SettingsIcon />
          {t.settings}
        </button>
      ) : null}
      {onExit ? (
        <button type="button" style={btn} onClick={onExit}>
          <ExitIcon />
          {t.exit}
        </button>
      ) : null}
    </div>
  );
}

/** 纹样包的圆钮一组：两张底图、设置与离开两个符号；没有时 undefined */
export function useRoundArt() {
  return usePackArt((p) => p.roundButton, (r) => ({ normal: r.normal, active: r.active, settings: r.icons.settings, quit: r.icons.quit }))?.[1];
}

/** 位图圆钮（纹样包 player.roundButton，ADR-072 补充）：空底钮按悬停换图，符号图叠在中间，文字在钮下（iconOnly 时只给读屏） */
export function RoundSysButton({ bg, icon, label, iconOnly, onClick }: { bg: { normal: string; active: string }; icon: string; label: string; iconOnly?: boolean; onClick: () => void }) {
  const s = useS();
  const [hover, setHover] = useState(false);
  return (
    <button
      type="button"
      style={s.menuSysBtn}
      {...(iconOnly ? { "aria-label": label, title: label } : null)}
      onClick={onClick}
      onMouseEnter={() => setHover(true)}
      onMouseLeave={() => setHover(false)}
      onFocus={() => setHover(true)}
      onBlur={() => setHover(false)}
    >
      <span aria-hidden="true" style={{ ...s.roundSysDisc, backgroundImage: `url("${hover ? bg.active : bg.normal}")` }}>
        <img src={icon} alt="" style={s.roundSysIcon} />
      </span>
      {iconOnly ? null : label}
    </button>
  );
}

/** 主菜单入口：剧情回廊、图鉴（有条目时，ADR-063）、结局收藏 */
/** galleryPercent：版式里没有探索度条时（poster），探索度写在剧情回廊入口上；有探索度条时不重复（P-126，同一个数只出现一次） */
function MenuEntries({ onGallery, onCodex, codexCount, codexNew, exploration: e, hasNew, galleryPercent }: TitleScreenProps & { galleryPercent?: boolean }) {
  const t = useStrings();
  return (
    <FitGroup>
      {onGallery ? <MenuEntry icon={<ScrollIcon />} label={t.gallery} count={galleryPercent && e ? `${e.percent}%` : undefined} onClick={onGallery} /> : null}
      {onCodex ? <MenuEntry icon={<CodexIcon />} label={t.codex} count={codexCount ? `${codexCount.collected} / ${codexCount.total}` : undefined} badge={codexNew} onClick={onCodex} /> : null}
      {onGallery && e && e.endingsTotal > 0 ? (
        <MenuEntry icon={<EndingIcon />} label={t.endingCollection} count={`${e.endingsReached} / ${e.endingsTotal}`} badge={hasNew} onClick={onGallery} />
      ) : null}
    </FitGroup>
  );
}

/** menu：封面左侧压暗，左栏作品名与竖排入口，左下探索度，右下「继续」（唐·宫阙设计稿） */
function MenuTitle(props: TitleScreenProps) {
  const { meta, onGallery, exploration: e, storylineCount } = props;
  const s = useS();
  const t = useStrings();
  const info = metaLine(t, e, storylineCount);
  return (
    <div style={{ ...s.layer, ...s.menuLayer }}>
      <Cover meta={meta} />
      <div style={s.menuFade} />
      <SystemBar onExit={props.onExit} onSettings={props.onSettings} branding={props.branding} />
      <div style={s.menuLeft}>
        <GameTitle meta={meta} style={s.menuTitle!} />
        {info ? <p style={s.menuMeta}>{info}</p> : null}
        {onGallery || props.onCodex ? (
          <nav aria-label={t.gallery} style={s.menuNav}>
            <MenuEntries {...props} />
          </nav>
        ) : null}
      </div>
      {e && e.shotsTotal > 0 ? (
        <div style={s.menuExploreDock}>
          <ExploreBar e={e} endingsEntry={!!onGallery && e.endingsTotal > 0} />
        </div>
      ) : null}
      <div style={s.menuResumeDock}>
        <ResumeBlock {...props} align="end" />
      </div>
    </div>
  );
}

/** poster：整幅封面，作品名居中压在上方，底部一排按钮与一行探索度 */
function PosterTitle(props: TitleScreenProps) {
  const { meta, onGallery, exploration: e, storylineCount } = props;
  const s = useS();
  const t = useStrings();
  const info = metaLine(t, e, storylineCount);
  return (
    <div style={{ ...s.layer, ...s.menuLayer }}>
      <Cover meta={meta} />
      <div style={s.posterFade} />
      <SystemBar onExit={props.onExit} onSettings={props.onSettings} />
      {/* 作品名居中：标识放左上角，与右上角的按钮对称 */}
      {props.branding ? <div style={{ ...SYSTEM_STYLES.branding, ...SYSTEM_STYLES.brandingTop }}>{props.branding}</div> : null}
      <div style={s.posterHead}>
        <GameTitle meta={meta} style={s.posterTitle!} />
        {info ? <p style={s.menuMeta}>{info}</p> : null}
      </div>
      <div style={s.posterDock}>
        <ResumeBlock {...props} align="center" />
        {onGallery || props.onCodex ? (
          <div style={s.posterLinks}>
            <MenuEntries {...props} galleryPercent />
          </div>
        ) : null}
      </div>
    </div>
  );
}

// ---------- framed：铭牌菜单（ADR-072，鹦鹉螺设计稿） ----------

/** 带框的入口：外形是主题的按钮名牌，图标嵌在双线小方框里；悬停与键盘焦点时填强调色并发光 */
/** icon 是字符串时为纹样包的图标位图地址（自带边框），否则是平台线性图标（套方框） */
function FramedEntry({ icon, label, count, badge, onClick }: { icon: ReactNode | string; label: string; count?: string; badge?: boolean; onClick: () => void }) {
  const s = useS();
  const [hover, setHover] = useState(false);
  const state = hover ? "active" : "normal";
  const body = useRef<HTMLSpanElement | null>(null);
  const name = useRef<HTMLSpanElement | null>(null);
  const scale = useFitScale(body, name, `${label}|${badge ? 1 : 0}|${count ?? ""}`);
  return (
    <PlayerButton
      state={state}
      roundedStyle={hover ? s.framedEntryRoundedHover! : s.framedEntryRounded!}
      shapedStyle={hover ? s.framedEntryHover! : s.framedEntry!}
      onClick={onClick}
      onMouseEnter={() => setHover(true)}
      onMouseLeave={() => setHover(false)}
      onFocus={() => setHover(true)}
      onBlur={() => setHover(false)}
    >
      <span ref={body} style={s.framedEntryBody}>
        {typeof icon === "string" ? <img src={icon} alt="" aria-hidden="true" style={s.framedIconImage} /> : <span style={s.framedIcon}>{icon}</span>}
        <span ref={name} style={scaled(s.framedEntryLabel, scale)} lang={scriptLang(label)}>
          {label}
        </span>
        {badge ? <NewBadge /> : null}
        {count ? <span style={hover ? s.framedEntryCountHover : s.framedEntryCount}>{count}</span> : null}
      </span>
    </PlayerButton>
  );
}

function FramedEntries({ onGallery, onCodex, codexCount, codexNew, exploration: e, hasNew }: TitleScreenProps) {
  const t = useStrings();
  const { compact } = useLayout();
  const art = usePackArt((p) => p.menuIcons, (i) => i)?.[1];
  const size = compact ? 22 : 28;
  return (
    <FitGroup>
      {onGallery ? <FramedEntry icon={art?.gallery ?? <ScrollIcon size={size} />} label={t.gallery} onClick={onGallery} /> : null}
      {onCodex ? <FramedEntry icon={art?.codex ?? <CodexIcon size={size} />} label={t.codex} count={codexCount ? `${codexCount.collected} / ${codexCount.total}` : undefined} badge={codexNew} onClick={onCodex} /> : null}
      {onGallery && e && e.endingsTotal > 0 ? (
        <FramedEntry icon={art?.ending ?? <EndingIcon size={size} />} label={t.endingCollection} count={`${e.endingsReached} / ${e.endingsTotal}`} badge={hasNew} onClick={onGallery} />
      ) : null}
    </FitGroup>
  );
}

/** 作品信息行两侧的饰线：一道渐隐的线，外端一颗菱形 */
function Rule({ flip }: { flip?: boolean }) {
  const s = useS();
  return (
    <span aria-hidden="true" style={{ ...s.framedRule, flexDirection: flip ? "row-reverse" : "row" }}>
      <span style={s.framedRuleGem} />
      <span style={{ ...s.framedRuleLine, transform: flip ? "scaleX(-1)" : undefined }} />
    </span>
  );
}

/**
 * 探索度一行：标签、带框的进度条、百分比；条上的菱形是结局（已达成实心），
 * 下面一行用同样的菱形作图例写明「结局」，玩家不会以为菱形能点；有「结局收藏」入口时数字在入口上，图例只写「结局」（P-126）。
 */
function FramedExplore({ e, endingsEntry }: { e: Exploration; endingsEntry: boolean }) {
  const s = useS();
  const t = useStrings();
  const marks = Math.min(e.endingsTotal, 6);
  const bitmap = usePackArt((p) => p.progress, (g) => ({ track: g.track, fill: g.fill, milestone: g.milestone, milestoneLit: g.milestoneLit }));
  return (
    <div style={s.menuExplore}>
      <div style={s.framedExploreRow}>
        <span style={s.framedExploreLabel}>{t.explored}</span>
        {bitmap ? (
          <BitmapBar art={bitmap[0]} urls={bitmap[1]} percent={e.percent} marks={marks} reached={e.endingsReached} label={t.explored} />
        ) : (
          <div style={s.framedBar} role="progressbar" aria-label={t.explored} aria-valuemin={0} aria-valuemax={100} aria-valuenow={e.percent}>
            <div style={{ ...s.framedBarFill, width: `calc(${e.percent}% - 4px)` }} />
            {Array.from({ length: marks }, (_, i) => (
              <div key={i} aria-hidden="true" style={{ ...(i < e.endingsReached ? s.framedMarkOn : s.framedMark), left: `calc(${((i + 1) / (marks + 1)) * 100}% - 6px)` }} />
            ))}
          </div>
        )}
        <span style={s.framedExplorePct}>{e.percent}%</span>
      </div>
      <p style={s.framedExploreText}>
        <span>{fill(t.exploredScenes, { a: e.shotsVisited, b: e.shotsTotal })}</span>
        {e.linesTotal > 1 ? <span>{fill(t.exploredLines, { a: e.linesWalked, b: e.linesTotal })}</span> : null}
        {e.endingsTotal > 0 ? (
          <span style={s.framedLegend}>
            <span aria-hidden="true" style={s.framedLegendGem} />
            {endingsEntry ? t.endingsLegend : fill(t.endingsCount, { a: e.endingsReached, b: e.endingsTotal })}
          </span>
        ) : null}
      </p>
    </div>
  );
}

/**
 * 位图进度条（纹样包 player.progress，ADR-072 补充）：空轨道按横向三宫格拉伸（两端保留 cap），
 * 填充图在两端之间横向平铺、按进度裁宽，结局节点按位置叠暗或亮的菱形。轨道高度跟布局走（紧凑 12 px，否则 18 px）。
 */
function BitmapBar({ art, urls, percent, marks, reached, label }: {
  art: NonNullable<PlayerGraphics["progress"]>;
  urls: { track: string; fill: string; milestone: string; milestoneLit: string };
  percent: number;
  marks: number;
  reached: number;
  label: string;
}) {
  const { compact } = useLayout();
  const h = compact ? 12 : 18;
  const k = h / art.trackSize[1];
  const cap = Math.round(art.cap * k * 10) / 10;
  const fillH = Math.max(2, Math.round(art.fillHeight * k));
  const m = Math.round(h * 1.4);
  return (
    <div role="progressbar" aria-label={label} aria-valuemin={0} aria-valuemax={100} aria-valuenow={percent} style={{ position: "relative", flex: 1, height: h }}>
      <div
        aria-hidden="true"
        style={{ position: "absolute", inset: 0, ...nineSlice({ url: urls.track, slice: [0, art.cap, 0, art.cap], width: [0, cap, 0, cap], fill: true }) }}
      />
      <div
        aria-hidden="true"
        style={{ position: "absolute", left: cap, top: (h - fillH) / 2, height: fillH, width: `calc((100% - ${cap * 2}px) * ${Math.max(0, Math.min(100, percent)) / 100})`, backgroundImage: `url("${urls.fill}")`, backgroundRepeat: "repeat-x", backgroundSize: `auto ${fillH}px` }}
      />
      {Array.from({ length: marks }, (_, i) => (
        <img key={i} aria-hidden="true" alt="" src={i < reached ? urls.milestoneLit : urls.milestone} style={{ position: "absolute", top: (h - m) / 2, width: m, height: m, left: `calc(${((i + 1) / (marks + 1)) * 100}% - ${m / 2}px)` }} />
      ))}
    </div>
  );
}

/** framed：menu 的骨架，入口换成带框的铭牌，作品信息行两侧饰线，探索度一行，主按钮发光（鹦鹉螺设计稿） */
function FramedTitle(props: TitleScreenProps) {
  const { meta, onGallery, exploration: e, storylineCount } = props;
  const s = useS();
  const t = useStrings();
  const info = metaLine(t, e, storylineCount);
  return (
    <div style={{ ...s.layer, ...s.menuLayer }}>
      <Cover meta={meta} style={s.framedCover} />
      <div style={s.framedFade} />
      <SystemBar onExit={props.onExit} onSettings={props.onSettings} branding={props.branding} framed />
      <div style={{ ...s.menuLeft, ...s.framedLeft }}>
        {/* 标题与信息行同宽：信息行两侧饰线伸到标题（文字或标题图）两端 */}
        <div style={s.framedHead}>
          <GameTitle meta={meta} style={s.framedTitle!} />
          {info ? (
            <p style={s.framedMeta}>
              <Rule />
              <span>{info}</span>
              <Rule flip />
            </p>
          ) : null}
        </div>
        {onGallery || props.onCodex ? (
          <nav aria-label={t.gallery} style={s.framedNav}>
            <FramedEntries {...props} />
          </nav>
        ) : null}
      </div>
      {e && e.shotsTotal > 0 ? (
        <div style={s.framedExploreDock}>
          <FramedExplore e={e} endingsEntry={!!onGallery && e.endingsTotal > 0} />
        </div>
      ) : null}
      <div style={s.menuResumeDock}>
        <ResumeBlock {...props} align="end" framed />
      </div>
    </div>
  );
}

export const TITLE_LAYOUTS: LayoutRegistry<TitleScreenProps> = { panel: PanelTitle, menu: MenuTitle, poster: PosterTitle, framed: FramedTitle };

export function TitleScreen(props: TitleScreenProps) {
  const Layout = useScreenLayout("title", TITLE_LAYOUTS);
  return <Layout {...props} />;
}

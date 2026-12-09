"use client";
import { useRef, useState, type CSSProperties, type ReactNode } from "react";
import type { PlayBundle } from "@actiwave/runtime-core";
import type { PlayerGraphics } from "@actiwave/theme";
import type { Exploration } from "../exploration";
import { fill, useStrings } from "../i18n";
import { useLayout } from "../layout";
import { usePackArt, useS, useSkinInfo } from "../styles-context";
import { NewBadge } from "./badge";
import { PlayerButton, useIsoLayoutEffect } from "./button";
import { PlayerPanel } from "./panel";
import { useScreenLayout, type LayoutRegistry } from "./registry";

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
}

/**
 * 作品标题（ADR-073）：作品给了标题图（作品名的位图字，透明底）就画图，标题文字留作替代文本；
 * 没给或图加载失败就写文字。图高约 1.3 个字高，宽度不超过所在列，跟文字一样随标题的对齐方式摆放。
 */
function GameTitle({ meta, style }: { meta: TitleScreenProps["meta"]; style: CSSProperties }) {
  const [broken, setBroken] = useState(false);
  const url = meta.titleImageUrl;
  if (!url || broken) return <h1 style={style}>{meta.title}</h1>;
  return (
    <h1 style={{ ...style, lineHeight: 1, textShadow: "none" }}>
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

/** panel（现状）：封面 + 半透明面板 + 竖排菜单 */
function PanelTitle({ meta, hasSave, onStart, onLoad, onGallery, onExit, onSettings, onCodex, codexNew }: TitleScreenProps) {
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
    </div>
  );
}

function Cover({ meta, style }: { meta: PlayBundle["meta"]; style?: CSSProperties }) {
  const s = useS();
  return meta.coverUrl ? <img src={meta.coverUrl} alt={meta.title} style={{ ...s.cover, ...style }} /> : <div style={s.coverFallback} />;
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

function resumeLine(t: ReturnType<typeof useStrings>, resume: TitleScreenProps["resume"]): string | null {
  if (!resume?.shot) return null;
  return [t.resumeAt, resume.storyline, `「${resume.shot}」`].filter(Boolean).join(" · ");
}

/** 探索度条：进度 + 结局菱形（已达成实心） */
function ExploreBar({ e }: { e: Exploration }) {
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
        {[fill(t.exploredScenes, { a: e.shotsVisited, b: e.shotsTotal }), e.linesTotal > 1 ? fill(t.exploredLines, { a: e.linesWalked, b: e.linesTotal }) : null, fill(t.endingsCount, { a: e.endingsReached, b: e.endingsTotal })]
          .filter(Boolean)
          .join(" · ")}
      </p>
    </div>
  );
}

/** 字号最多缩到原来的一半 */
const FIT_MIN = 0.5;

/**
 * 入口名放不下一行时按比例缩小字号（作品自定义的图鉴名最长 8 个字，C3）；放得下时不改样式。
 * 量的是入口里除名字外各项占掉的宽度，名字的自然宽度按当前缩放折回原字号；`layoutKey` 是入口里会变的内容（名字、角标、计数），
 * 变了就重量（进度异步读入后计数才出现，入口和名字的尺寸都不变，ResizeObserver 不会报）。
 */
function useFitScale(entry: React.RefObject<HTMLButtonElement | null>, name: React.RefObject<HTMLSpanElement | null>, layoutKey: string): number {
  const [scale, setScale] = useState(1);
  const current = useRef(1);
  useIsoLayoutEffect(() => {
    const fit = () => {
      const box = entry.current;
      const el = name.current;
      if (!box || !el) return;
      const cs = getComputedStyle(box);
      const kids = [...box.children] as HTMLElement[];
      const others = kids.reduce((sum, k) => (k === el ? sum : sum + k.getBoundingClientRect().width), 0);
      const room = box.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight) - others - (parseFloat(cs.columnGap) || 0) * (kids.length - 1);
      const natural = el.getBoundingClientRect().width / current.current;
      const next = natural <= room ? 1 : Math.max(FIT_MIN, Math.floor((room / natural) * 100) / 100);
      if (next !== current.current) {
        current.current = next;
        setScale(next);
      }
    };
    fit();
    // 入口变宽变窄（窗口尺寸）、名字变宽（网页字体载入后）都重量；缩放后的宽度折回原字号，结果不变就不再更新
    if (typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(fit);
    if (entry.current) ro.observe(entry.current);
    if (name.current) ro.observe(name.current);
    return () => ro.disconnect();
  }, [layoutKey]);
  return scale;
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
      <span ref={name} style={scaled(s.menuEntryLabel, scale)}>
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
  const line = hasSave ? resumeLine(t, resume) : null;
  return (
    <div style={{ ...s.menuResume, alignItems: align === "end" ? "flex-end" : "center" }}>
      {line ? <p style={s.menuResumeText}>{line}</p> : null}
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

function SystemBar({ onExit, onSettings, framed }: Pick<TitleScreenProps, "onExit" | "onSettings"> & { framed?: boolean }) {
  const s = useS();
  const t = useStrings();
  const round = usePackArt((p) => p.roundButton, (r) => ({ normal: r.normal, active: r.active, settings: r.icons.settings, quit: r.icons.quit }))?.[1];
  if (!onExit && !onSettings) return null;
  if (framed && round) {
    return (
      <div style={s.menuSys}>
        {onSettings ? <RoundSysButton bg={round} icon={round.settings} label={t.settings} onClick={onSettings} /> : null}
        {onExit ? <RoundSysButton bg={round} icon={round.quit} label={t.exit} onClick={onExit} /> : null}
      </div>
    );
  }
  const btn = framed ? { ...s.menuSysBtn, ...s.framedSysBtn } : s.menuSysBtn;
  return (
    <div style={s.menuSys}>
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

/** 位图圆钮（纹样包 player.roundButton，ADR-072 补充）：空底钮按悬停换图，符号图叠在中间，文字在钮下 */
function RoundSysButton({ bg, icon, label, onClick }: { bg: { normal: string; active: string }; icon: string; label: string; onClick: () => void }) {
  const s = useS();
  const [hover, setHover] = useState(false);
  return (
    <button
      type="button"
      style={s.menuSysBtn}
      onClick={onClick}
      onMouseEnter={() => setHover(true)}
      onMouseLeave={() => setHover(false)}
      onFocus={() => setHover(true)}
      onBlur={() => setHover(false)}
    >
      <span aria-hidden="true" style={{ ...s.roundSysDisc, backgroundImage: `url("${hover ? bg.active : bg.normal}")` }}>
        <img src={icon} alt="" style={s.roundSysIcon} />
      </span>
      {label}
    </button>
  );
}

/** 主菜单入口：剧情回廊、图鉴（有条目时，ADR-063）、结局收藏 */
function MenuEntries({ onGallery, onCodex, codexCount, codexNew, exploration: e, hasNew }: TitleScreenProps) {
  const t = useStrings();
  return (
    <>
      {onGallery ? <MenuEntry icon={<ScrollIcon />} label={t.gallery} count={e ? `${e.percent}%` : undefined} onClick={onGallery} /> : null}
      {onCodex ? <MenuEntry icon={<CodexIcon />} label={t.codex} count={codexCount ? `${codexCount.collected} / ${codexCount.total}` : undefined} badge={codexNew} onClick={onCodex} /> : null}
      {onGallery && e && e.endingsTotal > 0 ? (
        <MenuEntry icon={<EndingIcon />} label={t.endingCollection} count={`${e.endingsReached} / ${e.endingsTotal}`} badge={hasNew} onClick={onGallery} />
      ) : null}
    </>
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
      <SystemBar onExit={props.onExit} onSettings={props.onSettings} />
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
          <ExploreBar e={e} />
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
      <div style={s.posterHead}>
        <GameTitle meta={meta} style={s.posterTitle!} />
        {info ? <p style={s.menuMeta}>{info}</p> : null}
      </div>
      <div style={s.posterDock}>
        <ResumeBlock {...props} align="center" />
        {onGallery || props.onCodex ? (
          <div style={s.posterLinks}>
            <MenuEntries {...props} />
          </div>
        ) : null}
      </div>
    </div>
  );
}

// ---------- framed：铭牌菜单（ADR-072，鹦鹉螺设计稿） ----------

/** 入口名超过 5 个字（作品自定义的图鉴名）时按字数等比缩小，最多缩到 0.6 */
const framedLabelScale = (label: string) => Math.max(0.6, Math.min(1, 5 / [...label].length));

/** 带框的入口：外形是主题的按钮名牌，图标嵌在双线小方框里；悬停与键盘焦点时填强调色并发光 */
/** icon 是字符串时为纹样包的图标位图地址（自带边框），否则是平台线性图标（套方框） */
function FramedEntry({ icon, label, count, badge, onClick }: { icon: ReactNode | string; label: string; count?: string; badge?: boolean; onClick: () => void }) {
  const s = useS();
  const [hover, setHover] = useState(false);
  const state = hover ? "active" : "normal";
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
      <span style={s.framedEntryBody}>
        {typeof icon === "string" ? <img src={icon} alt="" aria-hidden="true" style={s.framedIconImage} /> : <span style={s.framedIcon}>{icon}</span>}
        <span style={scaled(s.framedEntryLabel, framedLabelScale(label))}>{label}</span>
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
    <>
      {onGallery ? <FramedEntry icon={art?.gallery ?? <ScrollIcon size={size} />} label={t.gallery} count={e ? `${e.percent}%` : undefined} onClick={onGallery} /> : null}
      {onCodex ? <FramedEntry icon={art?.codex ?? <CodexIcon size={size} />} label={t.codex} count={codexCount ? `${codexCount.collected} / ${codexCount.total}` : undefined} badge={codexNew} onClick={onCodex} /> : null}
      {onGallery && e && e.endingsTotal > 0 ? (
        <FramedEntry icon={art?.ending ?? <EndingIcon size={size} />} label={t.endingCollection} count={`${e.endingsReached} / ${e.endingsTotal}`} badge={hasNew} onClick={onGallery} />
      ) : null}
    </>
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
 * 下面一行用同样的菱形作图例写明「结局 a / b」，玩家不会以为菱形能点。
 */
function FramedExplore({ e }: { e: Exploration }) {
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
            {fill(t.endingsCount, { a: e.endingsReached, b: e.endingsTotal })}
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
        style={{ position: "absolute", inset: 0, boxSizing: "border-box", borderStyle: "solid", borderColor: "transparent", borderWidth: `0 ${cap}px`, borderImage: `url("${urls.track}") 0 ${art.cap} 0 ${art.cap} fill / 0 ${cap}px stretch` }}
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
      <SystemBar onExit={props.onExit} onSettings={props.onSettings} framed />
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
          <FramedExplore e={e} />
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

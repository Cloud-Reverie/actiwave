"use client";
import { useEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import type { CodexCategory, CodexEntry, CodexState, GallerySpoiler, PlayEntity } from "@actiwave/runtime-core";
import { fill, useStrings } from "../i18n";
import { useIsPreview, useLayout } from "../layout";
import type { PlayerStrings } from "../strings";
import type { Styles } from "../styles";
import { ScrollFrame, ScrollThemeScope } from "../scroll";
import { usePackArt, useS, useSkinInfo } from "../styles-context";
import { NewBadge } from "./badge";
import { CloseGlyph, TabButton, useTabArt } from "./pack-art";
import { PlayerPanel } from "./panel";
import { useScreenLayout, type LayoutRegistry } from "./registry";
import { scriptLang } from "../styles/tracking";

/** 图鉴页的数据（所有版式共用，ADR-063） */
export interface CodexScreenProps {
  state: CodexState;
  /** 已收录、还没点开看过的条目（新内容角标） */
  fresh: ReadonlySet<string>;
  /** 未收录条目按回廊剧透档位显示：hidden 只有剪影与问号，names 显示名字，open 显示全部资料 */
  spoiler: GallerySpoiler;
  /** 打开时定位的条目（字幕小卡「在图鉴中查看」，C2b） */
  focus?: string;
  /** 看到了某个已收录条目（记进度、消角标） */
  onView: (id: string) => void;
  onClose: () => void;
}

/** 图鉴分类的界面文案（图鉴分栏、结算页「新收入图鉴」） */
export const CATEGORY_LABEL: Record<CodexCategory, keyof PlayerStrings> = {
  character: "codexCharacter",
  item: "codexItem",
  scene: "codexScene",
  custom: "codexCustom",
};

/** 未收录条目能显示到什么程度 */
function known(entry: CodexEntry, spoiler: GallerySpoiler) {
  return { name: entry.collected || spoiler !== "hidden", details: entry.collected || spoiler === "open" };
}

function imageOf(e: PlayEntity): string | undefined {
  return e.type === "character" ? (e.fullFrontUrl ?? e.portraitUrl) : e.portraitUrl;
}

/** 分类、选中条目与看过的标记：两种版式共用 */
function useCodexNav({ state, fresh, focus, onView }: CodexScreenProps) {
  const byId = useMemo(() => new Map(state.entries.map((e) => [e.entity.id, e])), [state.entries]);
  const first = (entries: CodexEntry[]) => (entries.find((e) => e.collected) ?? entries[0])?.entity.id;
  const [selected, setSelected] = useState<string | undefined>(() => (focus && byId.has(focus) ? focus : first(state.categories[0]?.entries ?? [])));
  const entry = selected ? byId.get(selected) : undefined;
  const category = entry?.entity.type ?? state.categories[0]?.type;
  const entries = state.categories.find((c) => c.type === category)?.entries ?? [];
  // 选中即算看过：已收录的新条目消角标
  const viewRef = useRef(onView);
  viewRef.current = onView;
  useEffect(() => {
    if (selected && fresh.has(selected)) viewRef.current(selected);
  }, [selected, fresh]);
  return {
    byId,
    entry,
    category,
    entries,
    select: setSelected,
    pickCategory: (type: CodexCategory) => setSelected(first(state.categories.find((c) => c.type === type)?.entries ?? [])),
  };
}

/** Esc 关闭；打开时把焦点放进面板 */
function useDialog(onClose: () => void) {
  const panel = useRef<HTMLElement | null>(null);
  const preview = useIsPreview();
  useEffect(() => {
    if (preview) return;
    panel.current?.querySelector<HTMLElement>("[aria-selected=true],button")?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.stopPropagation();
      onClose();
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [preview, onClose]);
  return panel;
}

/** 未收录的剪影：人物画半身轮廓，其余画菱形，中间一个问号（不用条目自己的图，免得剧透） */
function Silhouette({ type, size, style }: { type: CodexCategory; size?: number; style?: CSSProperties }) {
  const { tokens: t } = useSkinInfo();
  const ground = t.mode === "light" ? "rgba(0,0,0,.1)" : "rgba(255,255,255,.1)";
  const line = t.mode === "light" ? "rgba(0,0,0,.28)" : "rgba(255,255,255,.28)";
  return (
    <svg aria-hidden="true" viewBox="0 0 40 40" width={size} height={size} style={{ display: "block", flexShrink: 0, ...style }} preserveAspectRatio="xMidYMid meet">
      {type === "character" ? (
        <path d="M20 7a7 7 0 1 1 0 14a7 7 0 1 1 0-14ZM7 37c0-8 6-13 13-13s13 5 13 13Z" fill={ground} stroke={line} strokeWidth={1} />
      ) : (
        <path d="M20 5L35 20L20 35L5 20Z" fill={ground} stroke={line} strokeWidth={1} />
      )}
      <text x="20" y={type === "character" ? 18 : 24.5} textAnchor="middle" fontSize={type === "character" ? 8 : 12} fill={t.inkMute} fontFamily="inherit">
        ?
      </text>
    </svg>
  );
}

/** 条目名的首字（按字素取，不拆开代理对） */
const initialOf = (name: string) => Array.from(name.trim())[0] ?? "";

function Thumb({ entry, spoiler }: { entry: CodexEntry; spoiler: GallerySpoiler }) {
  const s = useS();
  const shown = known(entry, spoiler).details;
  const src = shown ? imageOf(entry.entity) : undefined;
  if (src) return <img src={src} alt="" style={s.codexThumb} />;
  // 已知的条目没配图：写名字的首字。问号剪影只留给还没收录的条目，免得已收录的看起来像未知
  if (shown) {
    return (
      <span aria-hidden="true" style={s.codexThumbInitial}>
        {initialOf(entry.entity.name)}
      </span>
    );
  }
  return <Silhouette type={entry.entity.type} style={{ ...s.codexThumb, background: "none" }} />;
}

/** 图鉴大图在画框里的画布：单位与回廊的标准画框（160 × 100）一致，四周留出纹样包角花的位置 */
const FRAME_PAD = 16;
const FRAME_SIZE: Record<CodexCategory, { w: number; h: number }> = {
  character: { w: 150, h: 200 },
  item: { w: 160, h: 160 },
  scene: { w: 240, h: 135 },
  custom: { w: 240, h: 135 },
};

/**
 * 有主题时，图鉴大图画进主题的画框：与回廊同一个画框部件（ADR-061「播放器图形复用长卷部件」），
 * 形状随主题的 frame（圆角、切角、拱形、椭圆……），角花与上沿中饰随纹样包。
 * 没配图的已知条目画名字的首字；看不到详情的条目画成未解锁。
 */
function FramedFigure({ entity, src, locked, label }: { entity: PlayEntity; src?: string; locked: boolean; label: string }) {
  const s = useS();
  const t = useStrings();
  const { theme } = useSkinInfo();
  const { w, h } = FRAME_SIZE[entity.type];
  const box = { x: FRAME_PAD, y: FRAME_PAD, w, h };
  // 人物立绘框（纹样包 player.portraitFrame，ADR-072 补充）：头像裁成椭圆叠在位图框下；素材缺时用主题画框
  const portrait = usePackArt((p) => p.portraitFrame, (f) => ({ file: f.file }));
  const initial = (
    <text
      x={FRAME_PAD + w / 2}
      y={FRAME_PAD + h / 2}
      dy="0.36em"
      textAnchor="middle"
      style={{ fontFamily: "var(--sc-font)", fontSize: Math.round(Math.min(w, h) * 0.4), fontWeight: 700, fill: "var(--sc-ink-dim)" }}
    >
      {initialOf(entity.name)}
    </text>
  );
  if (portrait && entity.type === "character") {
    const [{ size: [fw, fh], opening: [ox, oy, ow, oh] }, { file }] = portrait;
    const pct = (v: number, of: number) => `${(v / of) * 100}%`;
    return (
      <figure style={s.codexFramed}>
        <div role="img" aria-label={label} style={{ position: "relative", width: "100%", aspectRatio: `${fw} / ${fh}` }}>
          <div
            style={{ position: "absolute", left: pct(ox, fw), top: pct(oy, fh), width: pct(ow, fw), height: pct(oh, fh), borderRadius: "50%", overflow: "hidden", background: "var(--frame-empty, rgba(0,0,0,0.35))", display: "flex", alignItems: "center", justifyContent: "center" }}
          >
            {!locked && src ? (
              <img src={src} alt="" style={{ width: "100%", height: "100%", objectFit: "cover", display: "block" }} />
            ) : (
              <span style={s.codexPortraitInitial}>{locked ? t.unknownMark : initialOf(entity.name)}</span>
            )}
          </div>
          <img src={file} alt="" aria-hidden="true" style={{ position: "absolute", inset: 0, width: "100%", height: "100%", pointerEvents: "none" }} />
        </div>
      </figure>
    );
  }
  return (
    <figure style={s.codexFramed}>
      <ScrollThemeScope theme={theme ?? null}>
        <svg role="img" aria-label={label} viewBox={`0 0 ${w + FRAME_PAD * 2} ${h + FRAME_PAD * 2}`} style={{ display: "block", width: "100%", height: "auto", overflow: "visible" }}>
          <ScrollFrame box={box} thumbUrl={locked ? null : src} state={locked ? "locked" : "normal"} fit={entity.type === "item" ? "meet" : "slice"} empty={initial} />
        </svg>
      </ScrollThemeScope>
    </figure>
  );
}

function EntryRow({ entry, active, fresh, spoiler, onPick }: { entry: CodexEntry; active: boolean; fresh: boolean; spoiler: GallerySpoiler; onPick: () => void }) {
  const s = useS();
  const t = useStrings();
  const k = known(entry, spoiler);
  const title = k.details ? entry.entity.player?.title : undefined;
  return (
    <li role="none">
      <button type="button" role="option" aria-selected={active} style={active ? s.codexRowOn : s.codexRow} onClick={onPick}>
        <Thumb entry={entry} spoiler={spoiler} />
        <span style={s.codexRowText}>
          <span style={k.name ? s.codexRowName : s.codexRowNameLocked} lang={k.name ? scriptLang(entry.entity.name) : undefined}>{k.name ? entry.entity.name : t.codexUnknown}</span>
          {title ? <span style={s.codexRowTitle}>{title}</span> : null}
        </span>
        {fresh ? <NewBadge size={14} /> : null}
      </button>
    </li>
  );
}

/** 条目详情：人物与物品图在左，地点与词条图在上；未收录按剧透档位收起 */
function EntryDetail({ entry, byId, spoiler, book, onPick }: { entry: CodexEntry; byId: Map<string, CodexEntry>; spoiler: GallerySpoiler; book?: boolean; onPick: (id: string) => void }) {
  const s = useS();
  const t = useStrings();
  const { theme } = useSkinInfo();
  const k = known(entry, spoiler);
  const e = entry.entity;
  const p = e.player;
  const src = k.details ? imageOf(e) : undefined;
  const split = e.type === "character" || e.type === "item";
  const imgStyle = e.type === "character" ? s.codexImgTall : e.type === "item" ? s.codexImgSquare : s.codexImgWide;
  const name = k.name ? e.name : t.codexUnknown;
  const figure =
    src || e.type !== "custom" ? (
      theme ? (
        <FramedFigure entity={e} src={src} locked={!k.details} label={name} />
      ) : (
        <figure style={book ? { ...s.codexFigure, ...s.codexBookFigure } : s.codexFigure}>
          {src ? <img src={src} alt={e.name} style={imgStyle} /> : <Silhouette type={e.type} style={{ ...imgStyle, padding: "12%", boxSizing: "border-box" }} />}
        </figure>
      )
    ) : null;
  const related = k.details ? (p?.related ?? []).map((id) => byId.get(id)).filter((r): r is CodexEntry => Boolean(r)) : [];
  // 书册：名字与头衔居中写在页眉，下面再排图与正文
  const head = book ? (
    <header style={s.codexBookHead}>
      <h3 style={s.codexBookName} lang={scriptLang(name)}>{name}</h3>
      <div style={s.codexRule}>
        <span style={s.codexRuleLine} />
        {k.details && p?.title ? <span lang={scriptLang(p.title)}>{p.title}</span> : <span aria-hidden="true">◆</span>}
        <span style={s.codexRuleLine} />
      </div>
    </header>
  ) : null;
  const text = (
    <div style={s.codexText}>
      {book ? null : (
        <>
          {k.details && p?.title ? <p style={s.codexEntityTitle} lang={scriptLang(p.title)}>{p.title}</p> : null}
          <h3 style={s.codexName} lang={scriptLang(name)}>{name}</h3>
        </>
      )}
      {!entry.collected ? (
        <>
          <p style={s.codexLocked}>{t.codexLocked}</p>
          {!k.details ? <p style={s.codexLockedHint}>{t.codexLockedHint}</p> : null}
        </>
      ) : null}
      {k.details && p?.aliases?.length ? (
        <p style={s.codexAliases}>
          {t.codexAliases}
          {t.colon}
          <span lang={scriptLang(p.aliases.join(""))}>{p.aliases.join(scriptLang(p.aliases.join("")) ? "、" : ", ")}</span>
        </p>
      ) : null}
      {k.details && p?.intro ? <p style={s.codexIntro}>{p.intro}</p> : null}
      {k.details && p?.bio ? <p style={s.codexBio}>{p.bio}</p> : null}
      {related.length ? (
        <div style={s.codexRelated}>
          <span style={s.codexRelatedLabel}>{t.codexRelated}</span>
          {related.map((r) => (
            <button key={r.entity.id} type="button" style={s.codexChip} onClick={() => onPick(r.entity.id)}>
              {known(r, spoiler).name ? r.entity.name : t.codexUnknown}
            </button>
          ))}
        </div>
      ) : null}
    </div>
  );
  const body = (
    <div style={split ? s.codexSplit : s.codexStack}>
      {figure}
      {text}
    </div>
  );
  return (
    <div style={s.codexStack} aria-live="polite">
      {head}
      {body}
    </div>
  );
}

const countOf = (entries: CodexEntry[]) => `${entries.filter((e) => e.collected).length} / ${entries.length}`;
const hasFresh = (entries: CodexEntry[], fresh: ReadonlySet<string>) => entries.some((e) => fresh.has(e.entity.id));

/** sidebar：左侧分类、中间条目列表、右侧详情（紧凑模式分类收成顶部标签） */
function SidebarCodex(props: CodexScreenProps) {
  const { state, fresh, spoiler, onClose } = props;
  const s = useS();
  const t = useStrings();
  const nav = useCodexNav(props);
  const panel = useDialog(onClose);
  return (
    <div style={s.codexOverlay} onClick={onClose}>
      <PlayerPanel ref={panel} role="dialog" aria-modal="true" aria-label={t.codex} style={s.codexPanel} glassStyle={s.settingsGlass} bodyStyle={s.codexBody} onClick={(e) => e.stopPropagation()}>
        {(p) => (
          <>
            <header style={p.codexHead}>
              <h2 style={p.codexTitle}>{t.codex}</h2>
              <span style={p.codexCount}>{fill(t.codexCollected, { a: state.collected.size, b: state.entries.length })}</span>
              <button type="button" style={p.codexClose} aria-label={t.close} title={t.close} onClick={onClose}>
                <CloseGlyph />
              </button>
            </header>
            <div style={p.codexGrid}>
              <CategoryTabs {...props} s={p} t={t} category={nav.category} onPick={nav.pickCategory} />
              <ul role="listbox" aria-label={nav.category ? t[CATEGORY_LABEL[nav.category]] : t.codex} style={p.codexList}>
                {nav.entries.map((e) => (
                  <EntryRow key={e.entity.id} entry={e} active={e === nav.entry} fresh={fresh.has(e.entity.id)} spoiler={spoiler} onPick={() => nav.select(e.entity.id)} />
                ))}
              </ul>
              <section style={p.codexDetail}>{nav.entry ? <EntryDetail entry={nav.entry} byId={nav.byId} spoiler={spoiler} onPick={nav.select} /> : null}</section>
            </div>
          </>
        )}
      </PlayerPanel>
    </div>
  );
}

function CategoryTabs({ state, fresh, s, t, category, onPick }: CodexScreenProps & { s: Styles; t: PlayerStrings; category?: CodexCategory; onPick: (type: CodexCategory) => void }) {
  return (
    <div role="tablist" aria-label={t.codex} style={s.codexTabs}>
      {state.categories.map((c) => (
        <button key={c.type} type="button" role="tab" aria-selected={c.type === category} style={c.type === category ? s.codexTabOn : s.codexTab} onClick={() => onPick(c.type)}>
          {t[CATEGORY_LABEL[c.type]]}
          {hasFresh(c.entries, fresh) ? <NewBadge size={12} /> : null}
          <span style={s.codexTabCount}>{countOf(c.entries)}</span>
        </button>
      ))}
    </div>
  );
}

/** book：书册。分类做书签挂在上沿，左页目录、右页详情，中间书脊，右页下方页码 */
function BookCodex(props: CodexScreenProps) {
  const { state, fresh, spoiler, onClose } = props;
  const s = useS();
  const t = useStrings();
  const { compact } = useLayout();
  const nav = useCodexNav(props);
  const panel = useDialog(onClose);
  const index = nav.entry ? nav.entries.indexOf(nav.entry) : -1;
  const tabArt = useTabArt();
  return (
    <div style={s.codexOverlay} onClick={onClose}>
      <PlayerPanel ref={panel} role="dialog" aria-modal="true" aria-label={t.codex} style={s.codexBookPanel} glassStyle={s.settingsGlass} bodyStyle={s.codexBookBody} onClick={(e) => e.stopPropagation()}>
        {(p) => (
          <>
            <div role="tablist" aria-label={t.codex} style={p.codexMarks}>
              {state.categories.map((c) => {
                const on = c.type === nav.category;
                const label = (
                  <>
                    {t[CATEGORY_LABEL[c.type]]}
                    {hasFresh(c.entries, fresh) ? <NewBadge size={compact ? 10 : 12} /> : null}
                  </>
                );
                return tabArt ? (
                  <TabButton key={c.type} tab={tabArt} on={on} role="tab" aria-selected={on} style={(on ? p.codexTabArtOn : p.codexTabArt)!} onClick={() => nav.pickCategory(c.type)}>
                    {label}
                  </TabButton>
                ) : (
                  <button key={c.type} type="button" role="tab" aria-selected={on} style={on ? p.codexMarkOn : p.codexMark} onClick={() => nav.pickCategory(c.type)}>
                    {label}
                  </button>
                );
              })}
            </div>
            <button type="button" style={p.codexBookClose} aria-label={t.close} title={t.close} onClick={onClose}>
              <CloseGlyph />
            </button>
            <div style={p.codexSpread}>
              <div style={p.codexPage}>
                <div style={p.codexPageHead}>
                  <h2 style={p.codexBookTitle}>{nav.category ? t[CATEGORY_LABEL[nav.category]] : t.codex}</h2>
                  <span style={p.codexCount}>{fill(t.codexCollected, { a: nav.entries.filter((e) => e.collected).length, b: nav.entries.length })}</span>
                </div>
                <ul role="listbox" aria-label={nav.category ? t[CATEGORY_LABEL[nav.category]] : t.codex} style={p.codexList}>
                  {nav.entries.map((e) => (
                    <EntryRow key={e.entity.id} entry={e} active={e === nav.entry} fresh={fresh.has(e.entity.id)} spoiler={spoiler} onPick={() => nav.select(e.entity.id)} />
                  ))}
                </ul>
              </div>
              <div style={p.codexSpine} aria-hidden="true" />
              <div style={p.codexPage}>
                <section style={{ ...p.codexDetail, flex: 1 }}>{nav.entry ? <EntryDetail entry={nav.entry} byId={nav.byId} spoiler={spoiler} book onPick={nav.select} /> : null}</section>
                {index >= 0 && nav.entries.length > 1 ? <div style={p.codexFolio}>— {index + 1} / {nav.entries.length} —</div> : null}
              </div>
            </div>
          </>
        )}
      </PlayerPanel>
    </div>
  );
}

export const CODEX_LAYOUTS: LayoutRegistry<CodexScreenProps> = { sidebar: SidebarCodex, book: BookCodex };

export function CodexScreen(props: CodexScreenProps) {
  const Layout = useScreenLayout("codex", CODEX_LAYOUTS);
  return <Layout {...props} />;
}

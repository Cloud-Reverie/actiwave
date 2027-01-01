"use client";
/**
 * 剧情回廊（ADR-053，规格 §8）：长卷的玩家视图。
 * - 横屏：长卷 + 右侧详情卡 + 底部结局收藏与本章进度。
 * - 竖屏手机：TB 长卷 + 点选一幕后从底部拉起抽屉。
 * 长卷用作品主题的内容层变量（无主题 = 凌波）；四周的栏与卡片用播放器配色。
 * 只读：进度由播放器记录，本组件只负责呈现与「回看 / 重玩」入口。
 */
import { useMemo, useState } from "react";
import { checkpointFor, normalizeGallery, playGraph, shotChapterIndex, type PlayBundle, type PlayProgress, type PlayStoryline } from "@actiwave/runtime-core";
import { buildScrollModel, computeDepth, sceneRoles, type ChoiceEdge, type SceneRole, type ScrollModel } from "@actiwave/story-map";
import { DEFAULT_THEME, galleryPanorama, getOrnament, normalizeTheme } from "@actiwave/theme";
import { chapterExitBox, ScrollBackdrop, ScrollLabelsContext, ScrollThemeScope, StoryMapView, type ScrollNodeStatus } from "./scroll";
import { chapterPercent, chapterScroll, lineChaptered, lineChapters, lineSummary, scrollBackdrop, type ChapterCard, type ChapterScroll } from "./chapters";
import { fill, useStrings, type PlayerStrings } from "./i18n";
import { safe, useLayout } from "./layout";
import { chapterHeading, chapterNo, lineNumbered, recapQuoteViews } from "./recap";
import { GalleryRoute, GalleryTabs } from "./screens/gallery-route";
import { EchoPanel } from "./screens/echoes";
import { PlayerPanel } from "./screens/panel";
import { choiceEdgesOf, nodeOfShot } from "./story";
import type { Styles } from "./player-styles";
import { scriptLang, track } from "./styles/tracking";

export interface GalleryScreenProps {
  bundle: PlayBundle;
  progress: PlayProgress;
  styles: Styles;
  /** 游戏当前所在（打开回廊时标「你在这里」） */
  current?: { storylineId?: string; shotId?: string; run?: string };
  /** 有可继续的进度（游戏中暂离、或有存档） */
  canContinue: boolean;
  portrait: boolean;
  onBack: () => void;
  onContinue: () => void;
  onRewatch: (shotId: string) => void;
  onReplay: (shotId: string) => void;
  /** 路线图（ADR-097）：从某一局选去这一章的那次选路重来；接着玩停在半路的另一局 */
  onPickAgain?: (run: string, chapter: string) => void;
  onResumeRun?: (run: string) => void;
  /** 回看章节结算时的语音音量与静音（玩家偏好） */
  voiceVolume?: number;
  muted?: boolean;
  /** 结算语音开始与结束：播放器据此压低标题画面的配乐（ADR-102） */
  onVoiceActive?: (active: boolean) => void;
}

type NodeView = "seen" | "unseen" | "locked";
type Graph = PlayStoryline["graph"];
type ExitStatus = NonNullable<ScrollNodeStatus["exit"]>;

interface LineView {
  line: PlayStoryline;
  model: ScrollModel<ScrollNodeStatus>;
  views: Map<string, NodeView>;
  focus?: string;
  depth: Map<string, number>;
  /** 节点 → 选择线（含图边）出边，用于「从这里还能走到」（整条线，跨章也算） */
  outs: Map<string, string[]>;
  /** 画面上的结局（分章时只有本章的） */
  endings: { nodeId: string; shotId: string }[];
  /** 整条线的结局（「从这里还能走到」） */
  allEndings: { nodeId: string; shotId: string }[];
  sceneCount: number;
  seenCount: number;
  /** 中层造型角色（B2a） */
  roles: Map<string, SceneRole>;
}

/** 分章画卷（ADR-064 E6）：子图、卷尾出口的状态、纹样包有没有出口造型 */
interface ChapterScope {
  sub: ChapterScroll;
  exits: Map<string, ExitStatus & { chapterId: string }>;
  packExit: boolean;
}

function buildLineView(
  bundle: PlayBundle,
  line: PlayStoryline,
  progress: PlayProgress,
  spoiler: "hidden" | "names" | "open",
  portrait: boolean,
  currentShot: string | undefined,
  t: PlayerStrings,
  scope?: ChapterScope,
): LineView {
  const full = playGraph(bundle, line);
  const graph: Graph = scope ? scope.sub.graph : full;
  const visited = new Set(progress.visitedShots);
  const taken = new Set(progress.takenLinks);
  const { edges: fullChoices, gated } = choiceEdgesOf(bundle, full);
  const choices: ChoiceEdge[] = scope ? scope.sub.choices : fullChoices;
  // 只经由带条件的图边或带条件的选项才能到达 = 未解锁（没走到时显示锁）；按整条线算，分章时进本章的连线也带着条件
  const unguardedIn = new Set<string>([
    ...full.edges.filter((e) => !e.guard).map((e) => e.to),
    ...fullChoices.filter((c) => !gated.has(c.id)).map((c) => c.to),
  ]);
  const views = new Map<string, NodeView>();
  for (const n of full.nodes) {
    if (n.kind === "start") continue;
    views.set(n.id, visited.has(n.shot) ? "seen" : unguardedIn.has(n.id) ? "unseen" : "locked");
  }
  const focus = currentShot ? nodeOfShot(graph, currentShot)?.id : undefined;
  const takenKey = (key: string) => taken.has(`${line.id}|${key.replace(/#\d+$/, "")}`);
  // 分章时汇到开始点、出口的连线对应原图的多条，走过其中一条就算走过
  const walked = scope ? (key: string) => (scope.sub.origin.get(key) ?? [key]).some(takenKey) : takenKey;

  const status = (shotId: string, nodeId: string): ScrollNodeStatus => {
    const exit = scope?.exits.get(nodeId);
    if (exit) {
      const { chapterId: _c, ...rest } = exit;
      return { title: exit.label, thumbUrl: null, beats: [], missing: false, state: exit.open ? "seen" : "locked", exit: rest };
    }
    const shot = bundle.shots[shotId];
    const title = shot?.title ?? shotId;
    const view = views.get(nodeId) ?? "unseen";
    const marker = nodeId === focus ? { marker: t.youAreHere } : {};
    if (view === "seen" || spoiler === "open") return { title, thumbUrl: shot?.thumbUrl ?? null, beats: [], missing: false, state: "seen", ...marker };
    const plaque = view === "locked" ? t.locked : t.unseen;
    return {
      title: spoiler === "names" ? title : plaque,
      thumbUrl: view === "locked" ? null : (shot?.thumbUrl ?? null),
      beats: [],
      missing: false,
      state: view,
      plaqueText: spoiler === "names" ? title : plaque,
      ...marker,
    };
  };

  const layout = line.layout;
  const raw = buildScrollModel<ScrollNodeStatus>({
    graph,
    choices,
    // 分章：子图重新排布，编辑器里存的整条线坐标与端点偏好不用
    layout: scope ? scope.sub.layout : layout?.nodes,
    ...(portrait || scope ? {} : { edgePrefs: layout?.edgePrefs, targetEdgePrefs: layout?.targetEdgePrefs }),
    orientation: portrait ? "tb" : "lr",
    focus,
    status,
    walked,
  });
  // 卷尾出口比结局章大：放大命中框与取景范围
  const nodes = scope ? raw.nodes.map((n) => (scope.exits.has(n.id) ? { ...n, outline: chapterExitBox(n.center, scope.packExit) } : n)) : raw.nodes;
  const bounds = scope ? unionBox([raw.bounds, ...nodes.filter((n) => scope.exits.has(n.id)).map((n) => n.outline)]) : raw.bounds;
  // 玩家端：没走过的轨道画虚线；条件只给提示，不显示变量；全隐藏时没去过的幕不透露选项文字
  const fromSeen = (id: string) => views.get(id) === "seen";
  const model: ScrollModel<ScrollNodeStatus> = {
    ...raw,
    nodes,
    bounds,
    tracks: raw.tracks.map((tr) => ({
      ...tr,
      orphan: tr.orphan || tr.tier !== "route",
      label: tr.label && (spoiler !== "hidden" || fromSeen(tr.from)) ? tr.label : undefined,
    })),
    gates: raw.gates.map((g) => ({ ...g, text: t.needsCondition })),
  };

  const outs = new Map<string, string[]>();
  for (const l of [...full.edges, ...fullChoices]) outs.set(l.from, [...(outs.get(l.from) ?? []), l.to]);
  const endingOf = (id: string) => {
    const n = full.nodes.find((x) => x.id === id);
    return n?.kind === "ending" ? { nodeId: n.id, shotId: n.shot } : null;
  };
  const endings = raw.endings.flatMap((id) => endingOf(id) ?? []);
  const allEndings = scope ? full.nodes.flatMap((n) => (n.kind === "ending" ? [{ nodeId: n.id, shotId: n.shot }] : [])) : endings;
  const scenes = graph.nodes.filter((n) => (n.kind === "shot" || n.kind === "ending") && !scope?.exits.has(n.id));
  return {
    line,
    model,
    views,
    focus,
    // 「第几幕」：选项跳转也算一步，问询与回环不算（ADR-065）
    depth: computeDepth(full, fullChoices),
    outs,
    endings,
    allEndings,
    sceneCount: scenes.length,
    seenCount: scenes.filter((n) => n.kind !== "start" && visited.has(n.shot)).length,
    roles: sceneRoles(graph, choices),
  };
}

function unionBox(boxes: { x: number; y: number; w: number; h: number }[]) {
  const x = Math.min(...boxes.map((b) => b.x));
  const y = Math.min(...boxes.map((b) => b.y));
  const r = Math.max(...boxes.map((b) => b.x + b.w));
  const bottom = Math.max(...boxes.map((b) => b.y + b.h));
  return { x, y, w: r - x, h: bottom - y };
}

/** 横屏回廊打开时的缩放下限：1 倍时关键幕首帧约 120 宽、名牌 12–13 像素 */
const GALLERY_READABLE = 1;
const GALLERY_READABLE_COMPACT = 0.7;

const noop = () => undefined;

export function GalleryScreen(props: GalleryScreenProps) {
  const { bundle, progress, styles: s, current, canContinue, portrait, onBack, onContinue, onRewatch, onReplay, onPickAgain = noop, onResumeRun = noop, voiceVolume, muted, onVoiceActive } = props;
  const t = useStrings();
  const { compact } = useLayout();
  const scrollLabels = useMemo(() => ({ ending: t.scrollEnding, endingMissing: t.scrollEndingMissing, start: t.scrollStart }), [t]);
  const spoiler = normalizeGallery(bundle.gallery).spoiler;
  const theme = useMemo(() => (bundle.theme ? normalizeTheme(bundle.theme) : DEFAULT_THEME), [bundle.theme]);
  const [lineId, setLineId] = useState(current?.storylineId ?? bundle.storylines[0]?.id);
  const line = bundle.storylines.find((l) => l.id === lineId) ?? bundle.storylines[0]!;
  const currentShot = current?.storylineId === line.id ? current.shotId : undefined;
  // 一章一卷（ADR-064 E6）：这条线按章分卷时先看章节列表，点开一章看本章画卷；从游戏里打开时直接到当前所在的章
  const chaptered = useMemo(() => lineChaptered(bundle, line), [bundle, line]);
  const cards = useMemo(() => (chaptered ? lineChapters(bundle, line, progress, currentShot) : []), [chaptered, bundle, line, progress, currentShot]);
  const [chapterId, setChapterId] = useState<string | null>(() => cards.find((c) => c.here && c.open)?.id ?? null);
  const card = chapterId ? cards.find((c) => c.id === chapterId && c.open) : undefined;
  const listMode = chaptered && !card;
  // 有章节路线的线（ADR-097）多一张路线图；走过一局以后回廊先开这一页
  const voyages = useMemo(() => (chaptered && line.route ? (progress.voyages ?? []).filter((v) => v.line === line.id) : []), [chaptered, line, progress.voyages]);
  const [tab, setTab] = useState<"list" | "route">(voyages.length ? "route" : "list");
  const routeMode = listMode && !!line.route && tab === "route";
  const numbered = lineNumbered(line);
  const packExit = Boolean(getOrnament(theme.ornament)?.player?.scenery?.exit);
  const scope = useMemo<ChapterScope | undefined>(() => {
    if (!card) return undefined;
    const opened = new Set(cards.filter((c) => c.open).map((c) => c.index));
    const sub = chapterScroll(bundle, line, card.index, (i) => opened.has(i));
    const exits = new Map(
      sub.exits.map((x) => {
        // 章节由玩家自己选先后的线（ADR-097）不写「第几章」：去过的写章名，没去过的只写未解锁
        if (!numbered) return [x.nodeId, { chapterId: x.chapterId, open: x.open, short: x.open ? t.nextChapter : t.unknownMark, label: x.open ? fill(t.toChapter, { n: bundle.chapters![x.index]!.title }) : t.locked }] as const;
        const no = chapterNo(t, x.index);
        return [x.nodeId, { chapterId: x.chapterId, open: x.open, short: no, label: fill(x.open ? t.toChapter : t.chapterLocked, { n: no }) }] as const;
      }),
    );
    return { sub, exits, packExit };
  }, [card, cards, bundle, line, t, packExit, numbered]);
  const view = useMemo(
    () => buildLineView(bundle, line, progress, spoiler, portrait, currentShot, t, scope),
    [bundle, line, progress, spoiler, portrait, currentShot, t, scope],
  );
  const [selected, setSelected] = useState<string | null>(portrait ? null : (view.focus ?? null));
  const selectedNode = selected && !listMode ? line.graph.nodes.find((n) => n.id === selected && n.kind !== "start") : undefined;
  const reached = new Set(progress.endings.map((e) => e.shot));
  // 分章画卷先用本章的画卷背景（ADR-064 E7），其次本线的（ADR-063 C9），再次纹样包全景
  const panorama = galleryPanorama(scrollBackdrop(bundle, line, card ? card.id : null), bundle.skin, portrait);
  const reachedHere = view.endings.filter((e) => reached.has(e.shotId)).length;
  const [recapOf, setRecapOf] = useState<ChapterCard | null>(null);
  const openChapter = (id: string | null) => {
    setChapterId(id);
    setSelected(null);
  };
  const switchLine = (id: string) => {
    // 切换剧情线：停在同一章，那条线没有这一章（或还没进过）就回到章节列表
    const next = bundle.storylines.find((l) => l.id === id);
    const keep = Boolean(chapterId && next && lineChaptered(bundle, next) && lineChapters(bundle, next, progress).some((c) => c.id === chapterId && c.open));
    setLineId(id);
    openChapter(keep ? chapterId : null);
  };

  const detail = (ps: Styles) => selectedNode && selectedNode.kind !== "start" ? (
    <SceneDetail
      key={selectedNode.id}
      s={ps}
      t={t}
      bundle={bundle}
      progress={progress}
      view={view}
      nodeId={selectedNode.id}
      shotId={selectedNode.shot}
      spoiler={spoiler}
      reached={reached}
      onRewatch={onRewatch}
      onReplay={onReplay}
    />
  ) : null;

  const mapInset = portrait
    ? { top: safe.top("118px"), bottom: safe.bottom("150px"), left: 0, right: 0 }
    : { top: safe.top("72px"), bottom: safe.bottom("164px"), left: 0, right: selectedNode ? safe.right("392px") : 0 };
  const lineName = (l: PlayStoryline) => l.title || (bundle.storylines.length > 1 ? `${t.storyline} ${bundle.storylines.indexOf(l) + 1}` : "");

  return (
    <ScrollLabelsContext.Provider value={scrollLabels}>
    <ScrollThemeScope theme={theme} style={s.galLayer}>
      <div role="region" aria-label={t.gallery} style={{ position: "absolute", inset: 0 }}>
      <ScrollBackdrop coverUrl={bundle.meta.coverUrl} panorama={panorama} stage="gallery" />
      {routeMode ? (
        <GalleryRoute key={line.id} bundle={bundle} line={line} cards={cards} voyages={voyages} run={current?.run} portrait={portrait} onOpen={openChapter} onRecap={setRecapOf} onPickAgain={onPickAgain} onResume={onResumeRun} />
      ) : listMode ? (
        <ChapterList s={s} t={t} cards={cards} numbered={numbered} portrait={portrait} onOpen={openChapter} onRecap={setRecapOf} />
      ) : (
        <div style={{ ...s.galMap, ...mapInset }}>
          <StoryMapView
            key={`${line.id}:${card?.id ?? ""}:${portrait ? "tb" : "lr"}`}
            model={view.model}
            backdrop={false}
            center={portrait ? view.focus : undefined}
            // 横屏：首帧与名牌要看得清，一章放不下就从「你在这里」或本章开头看起（手机横屏屏幕矮，下限放低）
            readableZoom={portrait ? undefined : compact ? GALLERY_READABLE_COMPACT : GALLERY_READABLE}
            anchor={view.focus}
            preview={!portrait}
            onSelect={(id) => {
              const exit = scope?.exits.get(id);
              if (!exit) setSelected(id);
              else if (exit.open) openChapter(exit.chapterId);
            }}
            maxZoom={portrait ? 1.1 : 1.3}
            padding={24}
            style={{ width: "100%", height: "100%" }}
            ariaLabel={card ? chapterHeading(t, card.index, card.title, numbered) : t.gallery}
            scenery={view.roles}
            decorSeed={`${bundle.meta.title}:${line.id}${card ? `:${card.id}` : ""}`}
          />
        </div>
      )}
      <TopBar
        s={s}
        t={t}
        bundle={bundle}
        lineId={line.id}
        onLine={switchLine}
        title={card ? chapterHeading(t, card.index, card.title, numbered) : bundle.meta.title}
        pills={listMode ? [] : [fill(t.seenScenes, { a: view.seenCount, b: view.sceneCount }), fill(t.endingsCount, { a: reachedHere, b: view.endings.length })]}
        chapter={card ? { onList: () => openChapter(null), onRecap: card.recap ? () => setRecapOf(card) : undefined, recapLater: !card.recap && card.hasRecap } : undefined}
        tabs={listMode && line.route ? { value: tab, onChange: setTab } : undefined}
        canContinue={canContinue}
        portrait={portrait}
        onBack={card ? () => openChapter(null) : onBack}
        onContinue={onContinue}
      />
      {!portrait && !listMode && <Legend s={s} t={t} />}
      {!portrait && selectedNode ? (
        <PlayerPanel variant="card" style={s.galCard} glassStyle={s.galCardGlass} bodyStyle={s.galCardBody}>
          {detail}
        </PlayerPanel>
      ) : null}
      {routeMode ? null : listMode ? (
        <ChapterListFooter s={s} t={t} bundle={bundle} line={line} lineName={lineName(line)} progress={progress} cards={cards} portrait={portrait} />
      ) : (
        <EndingStrip s={s} t={t} bundle={bundle} view={view} reached={reached} spoiler={spoiler} portrait={portrait} onPick={(id) => setSelected(id)} reachedHere={reachedHere} chapter={card} />
      )}
      {portrait && selectedNode ? (
        <>
          <div style={s.galDim} onClick={() => setSelected(null)} />
          <PlayerPanel variant="card" role="dialog" aria-label={t.gallery} style={s.galDrawer} glassStyle={s.galDrawerGlass} bodyStyle={s.galDrawerBody}>
            {(ps) => (
              <>
                <div style={ps.galGrip} />
                {detail(ps)}
              </>
            )}
          </PlayerPanel>
        </>
      ) : null}
      {recapOf ? (
        <EchoPanel
          heading={`${chapterHeading(t, recapOf.index, recapOf.title, numbered)} · ${t.recapLabel}`}
          lead={bundle.chapters?.[recapOf.index]?.recap?.event}
          echoes={recapEchoes(bundle, recapOf)}
          voiceVolume={voiceVolume}
          muted={muted}
          onVoiceActive={onVoiceActive}
          onClose={() => setRecapOf(null)}
        />
      ) : null}
      </div>
    </ScrollThemeScope>
    </ScrollLabelsContext.Provider>
  );
}

/**
 * 回看结算：进度里记的评语（说话人、台词、序号），台词与配音取作品里同一句的。
 * 有序号且说话人对得上时按序号取（换了语言也是当前语言的台词，ADR-074）；旧记录按台词找
 */
function recapEchoes(bundle: PlayBundle, card: ChapterCard) {
  const voiced = bundle.chapters?.[card.index]?.recap?.quotes ?? [];
  return recapQuoteViews(
    bundle,
    (card.recap?.quotes ?? []).map((q) => {
      const byIndex = q.index !== undefined && voiced[q.index]?.speaker === q.speaker ? voiced[q.index] : undefined;
      const same = byIndex ?? voiced.find((v) => v.speaker === q.speaker && v.text === q.text);
      const text = byIndex ? byIndex.text : q.text;
      return same?.voice ? { ...q, text, voice: same.voice } : { ...q, text };
    }),
  );
}

function TopBar({
  s, t, bundle, lineId, onLine, title, pills, chapter, tabs, canContinue, portrait, onBack, onContinue,
}: {
  s: Styles; t: PlayerStrings; bundle: PlayBundle; lineId: string; onLine: (id: string) => void; title: string; pills: string[];
  /** 分章画卷：回到章节列表、回看本章结算 */
  chapter?: { onList: () => void; onRecap?: () => void; recapLater: boolean };
  /** 有章节路线的线：章节列表 / 路线图 */
  tabs?: { value: "list" | "route"; onChange: (tab: "list" | "route") => void };
  canContinue: boolean; portrait: boolean; onBack: () => void; onContinue: () => void;
}) {
  const lines = bundle.storylines;
  const { compact } = useLayout();
  // 手机横屏的分章画卷：顶栏只留章名与两个按钮，「离开本章后可回看结算」不占位
  const tight = !!chapter && compact && !portrait;
  // 幕数与结局数：横屏时右下角的进度卡已经写着，顶栏不重复（P-126）；竖屏没有进度卡，才放在顶栏
  const shown = portrait ? pills : [];
  const heading = (
    <div style={{ ...s.galHeading, ...(portrait ? { flex: "1 1 0", padding: "4px 10px" } : {}) }}>
      <h2 style={{ ...s.galTitle, ...(portrait ? { fontSize: 17, letterSpacing: track(1) } : {}) }} lang={scriptLang(title)}>{title}</h2>
      <div style={s.galSub}>
        <span>{t.gallery}</span>
        {lines.length > 1
          ? lines.map((l, i) => (
              <button key={l.id} type="button" style={{ ...s.galLineBtn, ...(l.id === lineId ? s.galLineBtnActive : {}) }} aria-pressed={l.id === lineId} onClick={() => onLine(l.id)}>
                {l.title || `${t.storyline} ${i + 1}`}
              </button>
            ))
          : lines[0]?.title && lines[0].title !== title ? <span>· {lines[0].title}</span> : null}
      </div>
    </div>
  );
  const primary = (
    <button type="button" style={{ ...s.galPrimary, ...(portrait ? { padding: "8px 12px", fontSize: 13 } : {}) }} onClick={onContinue}>
      {canContinue ? t.continueGame : t.startGame}
    </button>
  );
  const chapterTools = chapter ? (
    <>
      {chapter.onRecap ? (
        <button type="button" style={{ ...s.galPill, ...s.galPillBtn }} data-chapter-recap="" onClick={chapter.onRecap}>
          {t.chapterRecapReview}
        </button>
      ) : chapter.recapLater && !tight ? (
        <span style={{ ...s.galPill, ...s.galPillMute }}>{t.chapterRecapLater}</span>
      ) : null}
      <button type="button" style={{ ...s.galPill, ...s.galPillBtn }} data-chapter-list="" onClick={chapter.onList}>
        {t.allChapters}
      </button>
    </>
  ) : null;
  const tabBar = tabs ? <GalleryTabs value={tabs.value} onChange={tabs.onChange} /> : null;
  if (portrait) {
    return (
      <div style={{ ...s.galTop, flexDirection: "column", alignItems: "stretch", gap: 8 }}>
        <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
          <button type="button" style={s.galBack} onClick={onBack} title={t.back} aria-label={t.back}>‹</button>
          {heading}
          {primary}
        </div>
        {tabBar}
        {shown.length || chapterTools ? (
          <div style={{ display: "flex", gap: 8, ...(chapterTools ? { flexWrap: "wrap" as const } : {}) }}>
            {shown.map((p) => (
              <span key={p} style={s.galPill}>{p}</span>
            ))}
            {chapterTools}
          </div>
        ) : null}
      </div>
    );
  }
  return (
    <div style={s.galTop}>
      <button type="button" style={s.galBack} onClick={onBack} title={t.back} aria-label={t.back}>‹</button>
      {heading}
      {tabBar}
      <div style={s.galSpacer} />
      {chapterTools}
      {shown.map((p) => (
        <span key={p} style={s.galPill}>{p}</span>
      ))}
      {primary}
    </div>
  );
}

function Legend({ s, t }: { s: Styles; t: PlayerStrings }) {
  const line = (dash?: string, color = "var(--sc-primary)", w = 3) => (
    <svg width="22" height="8" aria-hidden><path d="M1,4H21" style={{ stroke: color, strokeWidth: w, strokeDasharray: dash, strokeLinecap: "round" }} /></svg>
  );
  return (
    <div style={s.galLegend} aria-hidden>
      <span style={s.galLegendItem}>{line()}{t.legendWalked}</span>
      <span style={s.galLegendItem}><svg width="10" height="10"><circle cx="5" cy="5" r="4" style={{ fill: "var(--sc-primary)" }} /></svg>{t.legendCurrent}</span>
      <span style={s.galLegendItem}>{line("4 4", "var(--sc-idle)", 1.6)}{t.legendUnseen}</span>
      <span style={s.galLegendItem}>{line("2 5", "var(--sc-idle)", 1.6)}{t.legendLocked}</span>
    </div>
  );
}

function SceneDetail({
  s, t, bundle, progress, view, nodeId, shotId, spoiler, reached, onRewatch, onReplay,
}: {
  s: Styles; t: PlayerStrings; bundle: PlayBundle; progress: PlayProgress; view: LineView; nodeId: string; shotId: string;
  spoiler: "hidden" | "names" | "open"; reached: Set<string>; onRewatch: (shotId: string) => void; onReplay: (shotId: string) => void;
}) {
  const shot = bundle.shots[shotId];
  const state = view.views.get(nodeId) ?? "unseen";
  const seen = state === "seen";
  const reveal = seen || spoiler === "open";
  const showName = reveal || spoiler === "names";
  const title = showName ? (shot?.title ?? shotId) : state === "locked" ? t.locked : t.unseen;
  const checkpoint = seen ? checkpointFor(progress, bundle, shotId) : null;
  const chosen = new Set(progress.choices);
  const options = (shot?.choices ?? []).flatMap((c) => c.options);
  // 从这里还能走到的结局
  const ahead: { shotId: string; reached: boolean }[] = [];
  const seenNodes = new Set<string>([nodeId]);
  const queue = [nodeId];
  for (let i = 0; i < queue.length; i++) {
    for (const to of view.outs.get(queue[i]!) ?? []) {
      if (seenNodes.has(to)) continue;
      seenNodes.add(to);
      queue.push(to);
    }
  }
  for (const e of view.allEndings) if (seenNodes.has(e.nodeId) && e.nodeId !== nodeId) ahead.push({ shotId: e.shotId, reached: reached.has(e.shotId) });
  const sceneNo = view.depth.get(nodeId);

  return (
    <>
      <div style={s.galThumbBox}>
        {shot?.thumbUrl && state !== "locked" && (reveal || spoiler === "names") ? (
          <img src={shot.thumbUrl} alt="" style={{ ...s.galThumb, ...(reveal ? {} : s.galThumbVeiled) }} />
        ) : (
          <span aria-hidden>{state === "locked" ? <LockIcon /> : seen ? <PictureIcon /> : "?"}</span>
        )}
        {view.focus === nodeId ? <span style={s.galTag}>{t.youAreHere}</span> : null}
      </div>
      <div>
        <h3 style={s.galSceneTitle} lang={scriptLang(title)}>{title}</h3>
        {sceneNo ? <p style={s.galSceneNo}>{fill(t.sceneNo, { n: sceneNo })}</p> : null}
      </div>
      {reveal && shot?.summary ? <p style={s.galSummary}>{shot.summary}</p> : null}
      {!seen ? <p style={s.galNote}>{t.notSeenYet}</p> : null}
      {seen && options.length > 0 ? (
        <>
          <p style={s.galSection}>{t.choicesHere}</p>
          <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
            {options.map((o) => {
              const mine = chosen.has(`${shotId}:${o.id}`);
              return (
                <div key={o.id} style={{ ...s.galOption, ...(mine ? s.galOptionMine : {}) }}>
                  <span>{o.label}</span>
                  {mine ? <span style={s.galMine}>{t.yourChoice}</span> : null}
                </div>
              );
            })}
          </div>
        </>
      ) : null}
      {ahead.length > 0 ? (
        <>
          <p style={s.galSection}>{t.reachableEndings}</p>
          <div style={s.galChips}>
            {ahead.map((e) => (
              <span key={e.shotId} style={{ ...s.galChip, ...(e.reached ? s.galChipReached : {}) }}>
                {e.reached || spoiler !== "hidden" ? (bundle.shots[e.shotId]?.title ?? e.shotId) : t.unknownMark}
                {" · "}
                {e.reached ? t.reached : t.notReached}
              </span>
            ))}
          </div>
        </>
      ) : null}
      {seen ? (
        checkpoint ? (
          <div style={s.galActions}>
            <button type="button" style={s.galAction} onClick={() => onRewatch(shotId)}>{t.rewatch}</button>
            <button type="button" style={{ ...s.galAction, ...s.galActionPrimary }} onClick={() => onReplay(shotId)}>{t.replayFrom}</button>
          </div>
        ) : (
          <p style={s.galNote}>{t.replayUnavailable}</p>
        )
      ) : null}
    </>
  );
}

function EndingStrip({
  s, t, bundle, view, reached, spoiler, portrait, onPick, reachedHere, chapter,
}: {
  s: Styles; t: PlayerStrings; bundle: PlayBundle; view: LineView; reached: Set<string>; spoiler: "hidden" | "names" | "open";
  portrait: boolean; onPick: (nodeId: string) => void; reachedHere: number;
  /** 分章画卷：结局收藏与进度只算本章 */
  chapter?: ChapterCard;
}) {
  const explore = chapter?.exploration;
  const ratio = chapter ? (explore?.total ? explore.visited / explore.total : 0) : view.sceneCount ? view.seenCount / view.sceneCount : 0;
  const progressLine = chapter
    ? explore
      ? [
          fill(explore.visited === explore.total ? t.chapterScenesAll : t.chapterScenesSome, { a: explore.visited, b: explore.total }),
          explore.untried > 0 ? fill(t.recapUntried, { n: explore.untried }) : explore.visited > 0 ? t.chapterAllTried : null,
        ]
          .filter(Boolean)
          .join(" · ")
      : fill(t.endingsCount, { a: reachedHere, b: view.endings.length })
    : `${fill(t.seenScenes, { a: view.seenCount, b: view.sceneCount })} · ${fill(t.endingsCount, { a: reachedHere, b: view.endings.length })}`;
  return (
    <div style={{ ...s.galStrip, ...(portrait ? { height: "auto" } : {}) }}>
      <div style={s.galStripBody}>
        {!chapter || view.endings.length > 0 ? <p style={s.galSection}>{t.endingCollection}</p> : null}
        <div style={s.galEndings}>
          {view.endings.map((e) => {
            const got = reached.has(e.shotId);
            const shot = bundle.shots[e.shotId];
            const locked = view.views.get(e.nodeId) === "locked";
            const name = got || spoiler !== "hidden" ? (shot?.title ?? e.shotId) : locked ? t.hiddenEnding : t.unknownMark;
            const showImg = shot?.thumbUrl && (got || spoiler === "open");
            return (
              <button key={e.nodeId} type="button" style={{ ...s.galEnding, ...(got ? s.galEndingReached : {}), ...(portrait ? { width: 168, height: 96 } : {}) }} onClick={() => onPick(e.nodeId)}>
                {showImg ? <img src={shot!.thumbUrl!} alt="" style={s.galEndingImg} /> : <span style={s.galEndingQ} aria-hidden>?</span>}
                <span style={s.galEndingShade} />
                <span style={s.galEndingName}>{name}</span>
                <span style={s.galEndingState}>{got ? t.reached : t.notReached}</span>
              </button>
            );
          })}
        </div>
      </div>
      {!portrait && (
        <div style={s.galProgress} data-gallery-progress="">
          <svg width="54" height="54" viewBox="0 0 54 54" aria-hidden>
            <circle cx="27" cy="27" r="22" style={{ fill: "none", stroke: "currentColor", strokeOpacity: 0.18, strokeWidth: 5 }} />
            <circle
              cx="27" cy="27" r="22"
              transform="rotate(-90 27 27)"
              style={{ fill: "none", stroke: "var(--sc-primary)", strokeWidth: 5, strokeLinecap: "round", strokeDasharray: `${2 * Math.PI * 22 * ratio} ${2 * Math.PI * 22}` }}
            />
            <text x="27" y="31" textAnchor="middle" style={{ fontSize: 12, fill: "currentColor" }}>{Math.round(ratio * 100)}%</text>
          </svg>
          <div style={{ minWidth: 0 }}>
            {chapter ? <p style={{ ...s.galSection, marginBottom: 2 }}>{t.recapExplore}</p> : null}
            <p style={{ ...s.galSceneNo, margin: 0 }}>{progressLine}</p>
            {chapter ? null : <p style={{ ...s.galNote, marginTop: 4 }}>{t.progressNote}</p>}
          </div>
        </div>
      )}
    </div>
  );
}

/**
 * 章节列表（ADR-064 E6，设计稿「剧情回廊 · 章节列表」）：一行章节卷，卷首图、章序、章名、题记、本章探索与回看结算；
 * 没进过的章只写「第 N 章 · 未解锁」，不能点开。
 */
function ChapterList({ s, t, cards, numbered, portrait, onOpen, onRecap }: { s: Styles; t: PlayerStrings; cards: ChapterCard[]; numbered: boolean; portrait: boolean; onOpen: (id: string) => void; onRecap: (card: ChapterCard) => void }) {
  const { compact } = useLayout();
  return (
    <div style={{ ...s.galChapters, ...(portrait ? s.galChaptersPortrait : null) }}>
      <div style={{ ...s.galChapterRow, ...(portrait ? s.galChapterRowPortrait : null) }} role="list" aria-label={t.chapterList}>
      {cards.map((c) => {
        const no = chapterNo(t, c.index);
        const lockedLabel = numbered ? fill(t.chapterLocked, { n: no }) : t.locked;
        const pct = chapterPercent(c);
        return (
          <div key={c.id} role="listitem" style={{ ...s.galChapter, ...(portrait ? s.galChapterPortrait : compact ? s.galChapterCompact : null) }} data-chapter-card={c.open ? "open" : "locked"}>
            <PlayerPanel variant="card" style={{ height: "100%" }} glassStyle={s.galChapterGlass} bodyStyle={s.galChapterBody}>
              {(ps) => (
                <>
                  <button
                    type="button"
                    style={{ ...ps.galChapterOpen, ...(portrait ? { flexDirection: "row" as const } : null), ...(c.open ? null : ps.galChapterLocked) }}
                    disabled={!c.open}
                    aria-label={c.open ? `${chapterHeading(t, c.index, c.title, numbered)}${t.listSep}${fill(t.chapterExplore, { p: pct })}${c.here ? `${t.listSep}${t.youAreHere}` : ""}` : lockedLabel}
                    onClick={() => onOpen(c.id)}
                  >
                    <span style={{ ...ps.galChapterCoverBox, ...(portrait ? { width: 132, flex: "none" } : null) }}>
                      {c.coverUrl ? <img src={c.coverUrl} alt="" style={ps.galChapterCover} /> : <span aria-hidden style={ps.galChapterCoverEmpty}>{c.open ? <PictureIcon /> : <LockIcon />}</span>}
                      {c.here ? <span style={ps.galTag}>{t.youAreHere}</span> : null}
                    </span>
                    <span style={ps.galChapterText}>
                      {c.open ? (
                        <>
                          {numbered ? <span style={ps.galChapterNo}>{no}</span> : null}
                          <span style={ps.galChapterTitle} lang={scriptLang(c.title)}>{c.title}</span>
                          {c.epigraph && !compact ? <span style={ps.galChapterEpigraph}>{c.epigraph}</span> : null}
                        </>
                      ) : (
                        <span style={{ ...ps.galChapterNo, color: undefined }}>{lockedLabel}</span>
                      )}
                    </span>
                  </button>
                  {c.open ? (
                    <div style={ps.galChapterMeta}>
                      <span style={ps.galChapterBar} aria-hidden>
                        <span style={{ ...ps.galChapterBarFill, width: `${pct}%` }} />
                      </span>
                      <span style={ps.galChapterPct}>{fill(t.chapterExplore, { p: pct })}</span>
                      {c.recap ? (
                        <button type="button" style={ps.galChapterRecap} data-chapter-recap="" onClick={() => onRecap(c)}>
                          {t.chapterRecapReview}
                        </button>
                      ) : c.hasRecap ? (
                        <span style={ps.galChapterLater}>{t.chapterRecapLater}</span>
                      ) : null}
                    </div>
                  ) : null}
                </>
              )}
            </PlayerPanel>
          </div>
        );
      })}
      </div>
    </div>
  );
}

/** 章节列表底部：这条线的探索与章节进度，右侧结局收藏（已达成 / 全部） */
function ChapterListFooter({
  s, t, bundle, line, lineName, progress, cards, portrait,
}: {
  s: Styles; t: PlayerStrings; bundle: PlayBundle; line: PlayStoryline; lineName: string; progress: PlayProgress; cards: ChapterCard[]; portrait: boolean;
}) {
  const sum = lineSummary(bundle, line, progress, cards);
  const endings = line.graph.nodes.flatMap((n) => (n.kind === "ending" ? [n.shot] : []));
  const reached = new Set(progress.endings.map((e) => e.shot));
  const got = endings.filter((id) => reached.has(id)).length;
  return (
    <div style={{ ...s.galListFoot, ...(portrait ? { flexDirection: "column" as const, alignItems: "flex-start" } : null) }} data-chapter-summary="">
      <div style={{ minWidth: 0 }}>
        <p style={s.galListFootTitle}>{lineName ? fill(t.lineExplore, { line: lineName, p: sum.percent }) : fill(t.lineExploreAll, { p: sum.percent })}</p>
        <p style={s.galNote}>{fill(t.lineProgress, { a: sum.scenesSeen, b: sum.scenesTotal, c: sum.chaptersEntered, d: sum.recapsSeen })}</p>
      </div>
      <div style={s.galSpacer} />
      <span style={s.galPill}>{fill(t.endingsCount, { a: got, b: endings.length })}</span>
    </div>
  );
}

function LockIcon() {
  return (
    <svg width="30" height="34" viewBox="0 0 30 34" style={{ display: "block" }}>
      <path d="M8,15V10a7,7 0 0 1 14,0v5" style={{ fill: "none", stroke: "currentColor", strokeWidth: 2.6 }} />
      <rect x="4" y="15" width="22" height="16" rx="3" style={{ fill: "currentColor" }} />
    </svg>
  );
}

function PictureIcon() {
  return (
    <svg width="40" height="32" viewBox="0 0 40 32" style={{ display: "block", opacity: 0.6 }}>
      <rect x="2" y="2" width="36" height="28" rx="4" style={{ fill: "none", stroke: "currentColor", strokeWidth: 2 }} />
      <path d="M6,26l9-10 7,7 4-4 8,7" style={{ fill: "none", stroke: "currentColor", strokeWidth: 2, strokeLinejoin: "round" }} />
      <circle cx="28" cy="10" r="3" style={{ fill: "currentColor" }} />
    </svg>
  );
}

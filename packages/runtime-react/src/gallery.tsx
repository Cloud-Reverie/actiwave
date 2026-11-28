"use client";
/**
 * 剧情回廊（ADR-053，规格 §8）：长卷的玩家视图。
 * - 横屏：长卷 + 右侧详情卡 + 底部结局收藏与本章进度。
 * - 竖屏手机：TB 长卷 + 点选一幕后从底部拉起抽屉。
 * 长卷用作品主题的内容层变量（无主题 = 凌波）；四周的栏与卡片用播放器配色。
 * 只读：进度由播放器记录，本组件只负责呈现与「回看 / 重玩」入口。
 */
import { useMemo, useState } from "react";
import { checkpointFor, normalizeGallery, type PlayBundle, type PlayProgress, type PlayStoryline } from "@actiwave/runtime-core";
import { buildScrollModel, computeDepth, sceneRoles, type ChoiceEdge, type SceneRole, type ScrollModel } from "@actiwave/story-map";
import { DEFAULT_THEME, galleryPanorama, normalizeTheme } from "@actiwave/theme";
import { ScrollBackdrop, ScrollLabelsContext, ScrollThemeScope, StoryMapView, type ScrollNodeStatus } from "./scroll";
import { fill, useStrings, type PlayerStrings } from "./i18n";
import { PlayerPanel } from "./screens/panel";
import { choiceEdgesOf, nodeOfShot } from "./story";
import type { Styles } from "./player-styles";

export interface GalleryScreenProps {
  bundle: PlayBundle;
  progress: PlayProgress;
  styles: Styles;
  /** 游戏当前所在（打开回廊时标「你在这里」） */
  current?: { storylineId?: string; shotId?: string };
  /** 有可继续的进度（游戏中暂离、或有存档） */
  canContinue: boolean;
  portrait: boolean;
  onBack: () => void;
  onContinue: () => void;
  onRewatch: (shotId: string) => void;
  onReplay: (shotId: string) => void;
}

type NodeView = "seen" | "unseen" | "locked";
type Graph = PlayStoryline["graph"];

interface LineView {
  line: PlayStoryline;
  model: ScrollModel<ScrollNodeStatus>;
  views: Map<string, NodeView>;
  focus?: string;
  depth: Map<string, number>;
  /** 节点 → 选择线（含图边）出边，用于「从这里还能走到」 */
  outs: Map<string, string[]>;
  endings: { nodeId: string; shotId: string }[];
  sceneCount: number;
  seenCount: number;
  /** 中层造型角色（B2a） */
  roles: Map<string, SceneRole>;
}

function buildLineView(
  bundle: PlayBundle,
  line: PlayStoryline,
  progress: PlayProgress,
  spoiler: "hidden" | "names" | "open",
  portrait: boolean,
  currentShot: string | undefined,
  t: PlayerStrings,
): LineView {
  const { graph } = line;
  const visited = new Set(progress.visitedShots);
  const taken = new Set(progress.takenLinks);
  const { edges: choices, gated } = choiceEdgesOf(bundle, graph);
  // 只经由带条件的图边或带条件的选项才能到达 = 未解锁（没走到时显示锁）
  const unguardedIn = new Set<string>([
    ...graph.edges.filter((e) => !e.guard).map((e) => e.to),
    ...choices.filter((c) => !gated.has(c.id)).map((c) => c.to),
  ]);
  const views = new Map<string, NodeView>();
  for (const n of graph.nodes) {
    if (n.kind === "start") continue;
    views.set(n.id, visited.has(n.shot) ? "seen" : unguardedIn.has(n.id) ? "unseen" : "locked");
  }
  const focus = currentShot ? nodeOfShot(graph, currentShot)?.id : undefined;
  const walked = (key: string) => taken.has(`${line.id}|${key.replace(/#\d+$/, "")}`);

  const status = (shotId: string, nodeId: string): ScrollNodeStatus => {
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
    layout: layout?.nodes,
    ...(portrait ? {} : { edgePrefs: layout?.edgePrefs, targetEdgePrefs: layout?.targetEdgePrefs }),
    orientation: portrait ? "tb" : "lr",
    focus,
    status,
    walked,
  });
  // 玩家端：没走过的轨道画虚线；条件只给提示，不显示变量；全隐藏时没去过的幕不透露选项文字
  const fromSeen = (id: string) => views.get(id) === "seen";
  const model: ScrollModel<ScrollNodeStatus> = {
    ...raw,
    tracks: raw.tracks.map((tr) => ({
      ...tr,
      orphan: tr.orphan || tr.tier !== "route",
      label: tr.label && (spoiler !== "hidden" || fromSeen(tr.from)) ? tr.label : undefined,
    })),
    gates: raw.gates.map((g) => ({ ...g, text: t.needsCondition })),
  };

  const outs = new Map<string, string[]>();
  for (const l of [...graph.edges, ...choices]) outs.set(l.from, [...(outs.get(l.from) ?? []), l.to]);
  const endings = raw.endings
    .map((id) => graph.nodes.find((n) => n.id === id))
    .filter((n): n is Extract<Graph["nodes"][number], { kind: "ending" }> => n?.kind === "ending")
    .map((n) => ({ nodeId: n.id, shotId: n.shot }));
  const scenes = graph.nodes.filter((n) => n.kind === "shot" || n.kind === "ending");
  return {
    line,
    model,
    views,
    focus,
    depth: computeDepth(graph),
    outs,
    endings,
    sceneCount: scenes.length,
    seenCount: scenes.filter((n) => visited.has(n.shot)).length,
    roles: sceneRoles(graph, choices),
  };
}

export function GalleryScreen(props: GalleryScreenProps) {
  const { bundle, progress, styles: s, current, canContinue, portrait, onBack, onContinue, onRewatch, onReplay } = props;
  const t = useStrings();
  const scrollLabels = useMemo(() => ({ ending: t.scrollEnding, endingMissing: t.scrollEndingMissing, start: t.scrollStart }), [t]);
  const spoiler = normalizeGallery(bundle.gallery).spoiler;
  const theme = useMemo(() => (bundle.theme ? normalizeTheme(bundle.theme) : DEFAULT_THEME), [bundle.theme]);
  const [lineId, setLineId] = useState(current?.storylineId ?? bundle.storylines[0]?.id);
  const line = bundle.storylines.find((l) => l.id === lineId) ?? bundle.storylines[0]!;
  const currentShot = current?.storylineId === line.id ? current.shotId : undefined;
  const view = useMemo(
    () => buildLineView(bundle, line, progress, spoiler, portrait, currentShot, t),
    [bundle, line, progress, spoiler, portrait, currentShot, t],
  );
  const [selected, setSelected] = useState<string | null>(portrait ? null : (view.focus ?? null));
  const selectedNode = selected ? line.graph.nodes.find((n) => n.id === selected && n.kind !== "start") : undefined;
  const reached = new Set(progress.endings.map((e) => e.shot));
  // 本线的画卷背景优先，其次纹样包全景（ADR-063 C9）
  const panorama = galleryPanorama(line.backdrop, bundle.skin, portrait);
  const reachedHere = view.endings.filter((e) => reached.has(e.shotId)).length;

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
    ? { top: 118, bottom: 150, left: 0, right: 0 }
    : { top: 72, bottom: 164, left: 0, right: selectedNode ? 392 : 0 };

  return (
    <ScrollLabelsContext.Provider value={scrollLabels}>
    <ScrollThemeScope theme={theme} style={s.galLayer}>
      <div role="region" aria-label={t.gallery} style={{ position: "absolute", inset: 0 }}>
      <ScrollBackdrop coverUrl={bundle.meta.coverUrl} panorama={panorama} />
      <div style={{ ...s.galMap, ...mapInset }}>
        <StoryMapView
          key={`${line.id}:${portrait ? "tb" : "lr"}`}
          model={view.model}
          backdrop={false}
          center={portrait ? view.focus : undefined}
          onSelect={(id) => setSelected(id)}
          maxZoom={portrait ? 1.1 : 1.3}
          padding={24}
          style={{ width: "100%", height: "100%" }}
          ariaLabel={t.gallery}
          scenery={view.roles}
          decorSeed={`${bundle.meta.title}:${line.id}`}
        />
      </div>
      <TopBar s={s} t={t} bundle={bundle} lineId={line.id} onLine={(id) => { setLineId(id); setSelected(null); }} view={view} reachedHere={reachedHere} canContinue={canContinue} portrait={portrait} onBack={onBack} onContinue={onContinue} />
      {!portrait && <Legend s={s} t={t} />}
      {!portrait && selectedNode ? (
        <PlayerPanel variant="card" style={s.galCard} glassStyle={s.galCardGlass} bodyStyle={s.galCardBody}>
          {detail}
        </PlayerPanel>
      ) : null}
      <EndingStrip s={s} t={t} bundle={bundle} view={view} reached={reached} spoiler={spoiler} portrait={portrait} onPick={(id) => setSelected(id)} reachedHere={reachedHere} />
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
      </div>
    </ScrollThemeScope>
    </ScrollLabelsContext.Provider>
  );
}

function TopBar({
  s, t, bundle, lineId, onLine, view, reachedHere, canContinue, portrait, onBack, onContinue,
}: {
  s: Styles; t: PlayerStrings; bundle: PlayBundle; lineId: string; onLine: (id: string) => void; view: LineView; reachedHere: number;
  canContinue: boolean; portrait: boolean; onBack: () => void; onContinue: () => void;
}) {
  const scenes = fill(t.seenScenes, { a: view.seenCount, b: view.sceneCount });
  const endings = fill(t.endingsCount, { a: reachedHere, b: view.endings.length });
  const lines = bundle.storylines;
  const heading = (
    <div style={{ ...s.galHeading, ...(portrait ? { flex: "1 1 0", padding: "4px 10px" } : {}) }}>
      <h2 style={{ ...s.galTitle, ...(portrait ? { fontSize: 17, letterSpacing: 1 } : {}) }}>{bundle.meta.title}</h2>
      <div style={s.galSub}>
        <span>{t.gallery}</span>
        {lines.length > 1
          ? lines.map((l, i) => (
              <button key={l.id} type="button" style={{ ...s.galLineBtn, ...(l.id === lineId ? s.galLineBtnActive : {}) }} aria-pressed={l.id === lineId} onClick={() => onLine(l.id)}>
                {l.title || `${t.storyline} ${i + 1}`}
              </button>
            ))
          : lines[0]?.title ? <span>· {lines[0].title}</span> : null}
      </div>
    </div>
  );
  const primary = (
    <button type="button" style={{ ...s.galPrimary, ...(portrait ? { padding: "8px 12px", fontSize: 13 } : {}) }} onClick={onContinue}>
      {canContinue ? t.continueGame : t.startGame}
    </button>
  );
  if (portrait) {
    return (
      <div style={{ ...s.galTop, flexDirection: "column", alignItems: "stretch", gap: 8 }}>
        <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
          <button type="button" style={s.galBack} onClick={onBack} aria-label={t.back}>‹</button>
          {heading}
          {primary}
        </div>
        <div style={{ display: "flex", gap: 8 }}>
          <span style={s.galPill}>{scenes}</span>
          <span style={s.galPill}>{endings}</span>
        </div>
      </div>
    );
  }
  return (
    <div style={s.galTop}>
      <button type="button" style={s.galBack} onClick={onBack} aria-label={t.back}>‹</button>
      {heading}
      <div style={s.galSpacer} />
      <span style={s.galPill}>{scenes}</span>
      <span style={s.galPill}>{endings}</span>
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
  for (const e of view.endings) if (seenNodes.has(e.nodeId) && e.nodeId !== nodeId) ahead.push({ shotId: e.shotId, reached: reached.has(e.shotId) });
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
        <h3 style={s.galSceneTitle}>{title}</h3>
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
                {e.reached || spoiler !== "hidden" ? (bundle.shots[e.shotId]?.title ?? e.shotId) : "？"}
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
  s, t, bundle, view, reached, spoiler, portrait, onPick, reachedHere,
}: {
  s: Styles; t: PlayerStrings; bundle: PlayBundle; view: LineView; reached: Set<string>; spoiler: "hidden" | "names" | "open";
  portrait: boolean; onPick: (nodeId: string) => void; reachedHere: number;
}) {
  const ratio = view.sceneCount ? view.seenCount / view.sceneCount : 0;
  return (
    <div style={{ ...s.galStrip, ...(portrait ? { height: "auto" } : {}) }}>
      <div style={s.galStripBody}>
        <p style={s.galSection}>{t.endingCollection}</p>
        <div style={s.galEndings}>
          {view.endings.map((e) => {
            const got = reached.has(e.shotId);
            const shot = bundle.shots[e.shotId];
            const locked = view.views.get(e.nodeId) === "locked";
            const name = got || spoiler !== "hidden" ? (shot?.title ?? e.shotId) : locked ? t.hiddenEnding : "？";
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
        <div style={s.galProgress}>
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
            <p style={{ ...s.galSceneNo, margin: 0 }}>{fill(t.seenScenes, { a: view.seenCount, b: view.sceneCount })} · {fill(t.endingsCount, { a: reachedHere, b: view.endings.length })}</p>
            <p style={{ ...s.galNote, marginTop: 4 }}>{t.progressNote}</p>
          </div>
        </div>
      )}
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

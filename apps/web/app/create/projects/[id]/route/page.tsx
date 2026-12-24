"use client";

/**
 * 剧情 · 章节路线(ADR-097):玩家走完一章,接下来能去哪几章。
 * 每条剧情线一份;章里面的分镜怎么接还在画布上。这一页改了就自动存,能撤销;走不走得通随存随算。
 */
import {
  useCreatorCodex,
  useCreatorProject,
  useCreatorProjectGraph,
  useCreatorStorylines,
} from "@actiwave/api/react";
import type { ProjectDetail, ProjectGraph } from "@actiwave/api";
import { MAX_ROUTE_LINKS, routeProblems, startChapter, type ChapterRoute, type Graph } from "@actiwave/dsl";
import { playFrom, routeOrderNotes, routePlayProblems, routeSummary, routeWalker, type EngineState, type WalkStep } from "@actiwave/runtime-core";
import { ScrollBackdrop, ScrollThemeScope } from "@actiwave/runtime-react/scroll";
import { DEFAULT_THEME } from "@actiwave/theme";
import { Panel, ReactFlowProvider } from "@xyflow/react";
import "@xyflow/react/dist/style.css";
import Link from "next/link";
import { useParams, useRouter, useSearchParams } from "next/navigation";
import { Suspense, useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Island, IslandButton, IslandMenu, IslandSep, type IslandMenuItem } from "@/components/canvas-island";
import { CanvasStackNav } from "@/components/canvas-stack";
import { ViewIsland } from "@/components/canvas-view-island";
import { IslandIcon } from "@/components/icons";
import { Loading } from "@/components/loading";
import { SideSheet } from "@/components/side-sheet";
import { StoryTabs } from "@/components/story-tabs";
import { useAssistantFocus } from "@/lib/assistant-focus";
import { useFormFactor } from "@/lib/form-factor";
import { islandFrameProps } from "@/lib/island-theme";
import { usePathReport } from "@/lib/path-report";
import { setPlayFrom } from "@/lib/play-from";
import { countOf } from "@/lib/play-problems";
import { PlayFromDialog } from "./play-from";
import { RouteExample } from "./route-example";
import { patchMap } from "./route-look";
import { RouteLookEditor } from "./route-look-editor";
import { PANEL_ROOM, RouteStage, linkId, type Picked } from "./route-stage";
import type { RouteFlowContextValue, WalkMark } from "./route-flow";
import { WalkFoot, WalkPanel } from "./route-walk-panel";
import { StopPanel, stopSubtitle, type StopPanelProps } from "./stop-panel";
import {
  conditionBadge,
  freeSpot,
  jumpLines,
  linkProblem,
  openText,
  openedRoute,
  patchStop,
  routeShot,
  shotLookup,
  stopCards,
  stopNote,
  varTitles,
  withoutStop,
  type RouteContext,
  type StopCard,
} from "./route-view";
import { useRouteDraft, type RouteSaveState } from "./use-route-draft";
import { keepSteps, walkBadge, walkedLinks } from "./walk-view";

/** 画布窄过这个宽度,设置面板改成从右边滑出 */
const DOCK_MIN = 1000;
const NARROW_STAGE = 1100;
const NOTE_MS = 5000;

export default function ProjectRoutePage() {
  return (
    <Suspense fallback={<Loading />}>
      <RouteLoader />
    </Suspense>
  );
}

function RouteLoader() {
  const { id } = useParams<{ id: string }>();
  const search = useSearchParams();
  const lines = useCreatorStorylines(id);
  const line = search.get("storyline") ?? lines.data?.storylines[0]?.slug ?? null;
  const project = useCreatorProject(id);
  const graph = useCreatorProjectGraph(line ? id : "", line ?? undefined);
  const failed = lines.isError || project.isError || graph.isError;
  if (failed)
    return (
      <main className="create-main">
        <p className="form-error">没有读到这部作品的剧情。</p>
        <button
          type="button"
          className="graph-btn"
          onClick={() => {
            void lines.refetch();
            void project.refetch();
            void graph.refetch();
          }}
        >
          重试
        </button>
      </main>
    );
  if (!line || !project.data || !graph.data) return <Loading />;
  return (
    <RouteEditor
      key={`${id}:${line}`}
      projectId={id}
      line={line}
      lineTitle={lines.data?.storylines.find((l) => l.slug === line)?.title ?? line}
      backdropUrl={lines.data?.storylines.find((l) => l.slug === line)?.backdrop?.landscape.url ?? undefined}
      project={project.data}
      data={graph.data}
      initialStop={search.get("chapter")}
    />
  );
}

const EMPTY_GRAPH: Graph = { nodes: [], edges: [] };

function RouteEditor({ projectId, line, lineTitle, backdropUrl, project, data, initialStop }: { projectId: string; line: string; lineTitle: string; backdropUrl?: string; project: ProjectDetail; data: ProjectGraph; initialStop: string | null }) {
  const router = useRouter();
  const phone = useFormFactor() === "phone";
  const theme = project.theme ?? DEFAULT_THEME;
  const { data: codex } = useCreatorCodex(projectId);
  const entityName = useCallback((slug: string) => codex?.entities.find((e) => e.slug === slug)?.name, [codex]);
  const titleOf = useMemo(() => varTitles(project.variables, entityName, project.chapters ?? []), [project.variables, project.chapters, entityName]);
  const { playdata, run, refresh } = usePathReport(projectId);
  const draft = useRouteDraft(projectId, line, data, refresh);

  const [picked, setPicked] = useState<Picked>(initialStop ? { stop: initialStop } : null);
  const [width, setWidth] = useState(0);
  const [fitKey, setFitKey] = useState(0);
  const [note, setNote] = useState<string | null>(null);
  const [lookOpen, setLookOpen] = useState(false);
  const [exampleOpen, setExampleOpen] = useState(false);
  /** 正在走一遍:走过的几步;null = 没在走 */
  const [walkSteps, setWalkSteps] = useState<WalkStep[] | null>(null);
  /** 从哪一章开始试玩的那个框 */
  const [startAt, setStartAt] = useState<string | null>(null);
  /** 刚从资产库挑的图,接口还没给地址 */
  const [fresh, setFresh] = useState<Record<string, string>>({});
  useEffect(() => {
    if (!note) return;
    const t = setTimeout(() => setNote(null), NOTE_MS);
    return () => clearTimeout(t);
  }, [note]);

  // ---------- 看得见的 ----------
  const chapters = useMemo(() => project.chapters ?? [], [project.chapters]);
  const ctx = useMemo<RouteContext>(
    () => ({ graph: data.graph ?? EMPTY_GRAPH, shots: data.shots, chapters, pictures: { ...fresh, ...data.pictures } }),
    [data.graph, data.shots, data.pictures, chapters, fresh],
  );
  const on = draft.route?.on === true;
  const shown = useMemo(() => (on ? draft.route! : openedRoute(draft.route, ctx)), [on, draft.route, ctx]);
  const cards = useMemo(() => new Map(stopCards(shown, ctx).map((c) => [c.chapter, c])), [shown, ctx]);
  const first = useMemo(() => startChapter(ctx.graph, shotLookup(ctx.shots)), [ctx]);
  const jumps = useMemo(() => (on ? jumpLines(shown, ctx) : []), [on, shown, ctx]);
  const shotTitle = useCallback((s: string) => ctx.shots.find((x) => x.id === s)?.title || s, [ctx.shots]);
  const chapterTitle = useCallback((c: string) => chapters.find((x) => x.id === c)?.title ?? "已删除的章", [chapters]);

  // ---------- 走不走得通 ----------
  const local = useMemo(
    () =>
      on
        ? routeProblems({
            storylines: [{ id: line, title: lineTitle, graph: ctx.graph, route: shown }],
            shots: ctx.shots.map(routeShot),
            chapters,
          })
        : [],
    [on, line, lineTitle, ctx, shown, chapters],
  );
  // 路径表按存好的那份算;手上有没存的改动时先不下结论
  const report = run.state === "done" && draft.state === "saved" && !playdata.isFetching ? run.report : null;
  const problems = useMemo(() => {
    const played = report && playdata.data ? routePlayProblems(playdata.data, report).filter((p) => p.target.kind === "route" && p.target.storyline === line) : [];
    const said = new Set(local.map((p) => p.title));
    return [...local, ...played.filter((p) => !said.has(p.title))];
  }, [local, report, playdata.data, line]);
  const bad = useMemo(() => new Set(problems.flatMap((p) => (p.target.kind === "route" && p.target.chapter ? [p.target.chapter] : []))), [problems]);
  const covers = run.state === "done" ? run.report.stops : [];
  const orderNotes = useMemo(() => (playdata.data ? routeOrderNotes(playdata.data).filter((n) => n.storyline === line) : []), [playdata.data, line]);

  const badges = useMemo(
    () =>
      new Map(
        shown.stops.map((s) => {
          const open = openText(s.open, cards.get(s.chapter)?.before.length ?? 0);
          return [s.chapter, { ...(s.condition ? { lock: conditionBadge(s.condition, titleOf) } : {}), ...(open ? { open } : {}) }] as const;
        }),
      ),
    [shown, cards, titleOf],
  );

  // ---------- 走一遍、从某一章试玩 ----------
  const walking = on && walkSteps !== null;
  const walker = useMemo(() => (on && playdata.data ? routeWalker(playdata.data, line) : null), [on, playdata.data, line]);
  const walk = useMemo(() => (walker && walkSteps ? walker.walk(walkSteps) : null), [walker, walkSteps]);
  const walkMarks = useMemo<RouteFlowContextValue["walk"]>(() => {
    if (!walking) return undefined;
    const vars = walk?.state.vars ?? {};
    const marks = (walk?.stops ?? []).map((s): [string, WalkMark] => {
      if (s.state === "visited") return [s.chapter, { tone: "visited", order: s.order }];
      const badge = walk!.ending === undefined || s.state === "missed" ? walkBadge(s, vars, titleOf) : null;
      return [s.chapter, badge ?? { tone: "far" }];
    });
    return { marks: new Map(marks), links: walk ? walkedLinks(walk.steps) : new Set() };
  }, [walking, walk, titleOf]);
  const goWalk = (chapter: string) => {
    const mark = walkMarks?.marks.get(chapter);
    if (mark?.tone === "open") return setWalkSteps([...keepSteps(walk!.steps, walker!.reads), { chapter }]);
    if (mark && mark.tone !== "visited") setNote(`「${chapterTitle(chapter)}」现在还去不了。`);
  };
  const toggleWalk = () => {
    setPicked(null);
    setWalkSteps((s) => (s ? null : []));
    // 面板占掉右边一块:整条路线重新放进看得见的地方
    setFitKey((k) => k + 1);
  };
  const routeHref = `/create/projects/${projectId}/route?storyline=${encodeURIComponent(line)}`;
  const play = (state: EngineState, label: string, chapter?: string) => router.push(setPlayFrom(projectId, { label, back: chapter ? `${routeHref}&chapter=${encodeURIComponent(chapter)}` : routeHref, state }));

  // ---------- 改 ----------
  const { change, undo } = draft;
  const link = useCallback(
    (from: string, to: string) => {
      const why = linkProblem(shown, from, to, first, chapterTitle) ?? (shown.links.length >= MAX_ROUTE_LINKS ? `最多接 ${MAX_ROUTE_LINKS} 条线。` : null);
      if (why) return setNote(why);
      change({ ...shown, links: [...shown.links, { from, to }] });
    },
    [shown, first, chapterTitle, change],
  );
  const unlink = useCallback((from: string, to: string) => change({ ...shown, links: shown.links.filter((l) => l.from !== from || l.to !== to) }), [shown, change]);
  const remove = useCallback(
    (stops: readonly string[]) => {
      const gone = stops.filter((c) => c !== first);
      if (gone.length === 0) return setNote("故事从这一章开始，不能移出路线。");
      change(gone.reduce(withoutStop, shown));
      setPicked(null);
    },
    [shown, first, change],
  );
  const add = (chapter: string) => {
    change({ ...shown, stops: [...shown.stops, { chapter, at: freeSpot(shown) }] });
    setPicked({ stop: chapter });
  };
  const open = () => {
    change(openedRoute(draft.route, ctx));
    setPicked(null);
    setFitKey((k) => k + 1);
  };

  // Ctrl/⌘ Z 撤销;Esc 收起设置面板。正在打字时交给输入框自己
  const undoRef = useRef(undo);
  undoRef.current = undo;
  const escRef = useRef(() => undefined as void);
  escRef.current = () => (walking ? toggleWalk() : setPicked(null));
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement | null;
      if (e.defaultPrevented || el?.closest("input, textarea, [contenteditable=true], [role=dialog]")) return;
      if (e.key === "Escape") escRef.current();
      if ((e.ctrlKey || e.metaKey) && !e.shiftKey && e.key.toLowerCase() === "z" && undoRef.current) {
        e.preventDefault();
        undoRef.current();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  // ---------- 设置面板 ----------
  const stopId = on && !walking && picked && "stop" in picked ? picked.stop : null;
  const stop = shown.stops.find((s) => s.chapter === stopId);
  const card = stop && cards.get(stop.chapter);
  useAssistantFocus({ storyline: { id: line, label: lineTitle }, chapter: card ? { id: card.chapter, label: card.title } : null });
  const panel: StopPanelProps | null =
    stop && card
      ? {
          projectId,
          stop,
          card,
          cards,
          ctx,
          variables: project.variables,
          titleOf,
          entityName,
          cover: covers.find((c) => c.storylineId === line && c.chapter === stop.chapter),
          stale: !report,
          jumps: jumps.filter((j) => j.from === stop.chapter),
          notes: orderNotes.filter((n) => n.chapter === stop.chapter),
          onPatch: (patch, key) => change(patchStop(shown, stop.chapter, patch), key),
          onPicture: (assetId, url) => {
            if (url) setFresh((f) => ({ ...f, [assetId]: url }));
            change(patchStop(shown, stop.chapter, { picture: { assetId } }));
          },
          onLink: link,
          onUnlink: unlink,
          onOpenStop: (chapter) => setPicked({ stop: chapter }),
          onPlayFrom: () => (stop.chapter === first ? router.push(`/create/projects/${projectId}/play`) : setStartAt(stop.chapter)),
          canPlayFrom: walker !== null,
          onRemove: () => remove([stop.chapter]),
        }
      : null;
  const docked = !phone && width >= DOCK_MIN;
  // 面板停靠着时,两个浮岛只剩左边那一段可排
  const styling = on && lookOpen;
  const sided = docked && (Boolean(panel) || walking);
  const narrow = width > 0 && width - (sided ? PANEL_ROOM : 0) < NARROW_STAGE;

  // ---------- 岛 ----------
  const chaptersHref = `/create/projects/${projectId}/graph?panel=chapters&storyline=${encodeURIComponent(line)}`;
  const spare = chapters.filter((c) => !shown.stops.some((s) => s.chapter === c.id));
  const addItems: IslandMenuItem[] = [
    ...spare.map((c) => ({ key: c.id, label: c.title, icon: "chapter" as const, onSelect: () => add(c.id) })),
    { key: "new", label: "新建一章", icon: "plus" as const, note: "到画布的「章节」里加，再把分镜分进去", onSelect: () => router.push(chaptersHref) },
  ];
  const addMenu = (
    <IslandMenu icon="plus" label="添加章节" ariaLabel="添加章节" align="start" collapsible={!phone} items={addItems} {...(spare.length ? { heading: "还没放进路线的章" } : {})} />
  );
  const stackNav = (
    <CanvasStackNav
      compact={phone}
      variant={phone ? "inline" : "float"}
      titles={{ project: project.title }}
      actions={[
        ...(on ? [{ key: "off", label: "关掉章节路线", icon: "close" as const, onSelect: () => change({ ...shown, on: false }) }] : []),
        { key: "chapters", label: "管理章节", icon: "chapter" as const, onSelect: () => router.push(chaptersHref) },
      ]}
      {...(on
        ? {
            trailing: (
              <>
                {addMenu}
                <IslandButton
                  icon="layout"
                  label="自动排列"
                  collapsible
                  title="按先后顺序重新排开每一章的卡片"
                  onClick={() => {
                    change({ ...shown, stops: shown.stops.map(({ at: _at, ...s }) => s) });
                    setFitKey((k) => k + 1);
                  }}
                />
              </>
            ),
          }
        : {})}
    />
  );
  const tools = (
    <>
      <IslandButton icon="undo" aria-label="撤销上一步" title="撤销上一步（Ctrl/⌘ Z）" disabled={!undo} onClick={() => undo?.()} />
      <SaveState state={draft.state} />
    </>
  );
  const openLook = () => {
    setPicked(null);
    setWalkSteps(null);
    setLookOpen(true);
  };
  const walkButton = <IslandButton icon="walk" label={phone ? undefined : "走一遍"} collapsible={!phone} on={walking} aria-label="走一遍" aria-pressed={walking} title="像玩家那样一章一章点着走，看能去哪、好感变成多少" onClick={toggleWalk} />;
  const walkBody = walk ? (
    <WalkPanel walker={walker!} walk={walk} cards={cards} titleOf={titleOf} shotTitle={shotTitle} onWalk={setWalkSteps} />
  ) : (
    <div className="route-panel-body">
      {playdata.isPending || playdata.isFetching ? (
        <p className="route-hint">正在读剧情…</p>
      ) : (
        <p className="route-hint">
          故事还没接完，暂时走不了。<Link href={`/create/projects/${projectId}/play`}>看差在哪</Link>
        </p>
      )}
    </div>
  );
  const walkFoot = walk && (
    <WalkFoot
      walk={walk}
      walker={walker!}
      onWalk={setWalkSteps}
      onPlay={() => {
        const state = playFrom(walk.state, playdata.data!);
        const at = state.phase === "route" ? undefined : state.visitedChapters?.at(-1);
        play(state, at ? chapterTitle(at) : "选下一章");
      }}
    />
  );
  const closeLook = useCallback(() => setLookOpen(false), []);
  const look = styling && (
    <RouteLookEditor
      projectId={projectId}
      storyline={line}
      route={shown}
      cards={cards}
      pictures={ctx.pictures}
      theme={project.theme ?? null}
      backdropUrl={backdropUrl}
      docked={docked}
      tools={tools}
      onChange={change}
      onPicture={(assetId, url) => {
        if (url) setFresh((f) => ({ ...f, [assetId]: url }));
        change(patchMap(shown, { picture: { assetId } }));
      }}
      onClose={closeLook}
    />
  );
  const flow = useMemo<RouteFlowContextValue>(() => ({ cards, badges: on ? badges : new Map(), bad, preview: !on, ...(walkMarks ? { walk: walkMarks } : {}), onUnlink: unlink }), [cards, badges, bad, on, walkMarks, unlink]);

  const summary = report ? routeSummary(report, line) : null;
  const verdict = (
    <Verdict
      problems={problems}
      working={run.state === "running" || playdata.isFetching || draft.state === "saving"}
      unsaved={draft.state === "failed" || draft.state === "conflict"}
      broken={playdata.isError || run.state === "failed"}
      summary={summary}
      pathsHref={`/create/projects/${projectId}/paths?storyline=${encodeURIComponent(line)}`}
      playHref={`/create/projects/${projectId}/play`}
      onPick={(chapter) => setPicked({ stop: chapter })}
    />
  );

  const enough = chapters.length >= 2 && shown.stops.length > 0;
  const intro = (
    <div className="route-intro">
      {enough ? (
        <>
          <h2>{draft.route ? "章节路线现在关着" : "现在玩家只能一章接一章往下玩"}</h2>
          <p>
            {draft.route
              ? "玩家还是一章接一章往下玩。之前接好的线都留着，打开就能接着用。"
              : "打开章节路线，玩家走完一章，就能自己挑下一章去哪。刚打开时会按现在的顺序连好，玩起来和原来一样。你再把线接成想要的样子。"}
          </p>
          <ul className="route-ticks">
            {["每一章里的分镜和选项都不用动", "随时可以关掉，接好的线会留着", "适合先去哪都说得通的故事，比如航海、查案"].map((t) => (
              <li key={t}>
                <IslandIcon name="check" size={16} />
                {t}
              </li>
            ))}
          </ul>
          <div className="route-row">
            <button type="button" className="graph-btn primary" onClick={open}>
              让玩家自己选路
            </button>
            <button type="button" className="route-text-btn" onClick={() => setExampleOpen(true)}>
              看一个接好的例子
            </button>
          </div>
        </>
      ) : (
        <>
          <h2>先把剧情分成几章</h2>
          <p>章节路线让玩家在章和章之间选下一站，所以至少要有两章，并且这条线上的分镜要分到章里。现在{chapters.length === 0 ? "还没有分章" : chapters.length === 1 ? "只有一章" : "这条线上的分镜还没分章"}。</p>
          <div className="route-row">
            <button type="button" className="graph-btn primary" onClick={() => router.push(chaptersHref)}>
              去分章
            </button>
            <button type="button" className="route-text-btn" onClick={() => setExampleOpen(true)}>
              看一个接好的例子
            </button>
          </div>
        </>
      )}
    </div>
  );

  return (
    <div className="graph-page scroll-mode">
      <div className="canvas-workspace-bar">
        {phone ? (
          <div className="canvas-bar-nav">{stackNav}</div>
        ) : (
          <div className="canvas-bar-title">
            <span className="eyebrow">{project.title}</span>
            <strong>剧情</strong>
          </div>
        )}
        <StoryTabs projectId={projectId} value="route" storyline={line} />
      </div>
      <div className="canvas-frame" {...islandFrameProps(theme)}>
        {!phone && !(styling && docked) && stackNav}
        <ScrollThemeScope theme={theme} className={`graph-canvas scroll-stage route-stage${narrow ? " stage-narrow" : ""}${sided ? " with-panel" : ""}${styling && docked ? " styling" : ""}`}>
          <ScrollBackdrop coverUrl={project.coverUrl} />
          {docked && look}
          {!draft.ready ? null : phone ? (
            <div className="route-list-page">
              {on ? (
                <>
                  <Island className="route-phone-bar" role="toolbar" aria-label="章节路线">
                    {addMenu}
                    <IslandButton icon="image" aria-label="选路页样式" title="选路页样式" onClick={openLook} />
                    {walkButton}
                    <IslandButton icon="undo" aria-label="撤销上一步" disabled={!undo} onClick={() => undo?.()} />
                    <IslandSep />
                    <SaveState state={draft.state} />
                  </Island>
                  <StopList route={shown} cards={cards} badges={badges} bad={bad} onPick={(chapter) => setPicked({ stop: chapter })} />
                  <div className="route-phone-foot">{verdict}</div>
                </>
              ) : (
                intro
              )}
            </div>
          ) : (
            <ReactFlowProvider>
              <RouteStage
                route={shown}
                flow={flow}
                jumps={jumps}
                picked={picked}
                panelOpen={sided}
                fitKey={fitKey}
                onPick={(next) => (walking ? next && "stop" in next && goWalk(next.stop) : setPicked(next))}
                onMove={(at) => change({ ...shown, stops: shown.stops.map((s) => ({ ...s, at: roundPoint(at.get(s.chapter)!) })) })}
                onLink={link}
                onDelete={(stops, links) => {
                  if (stops.length) return remove(stops);
                  const gone = new Set(links.map((l) => linkId(l.from, l.to)));
                  change({ ...shown, links: shown.links.filter((l) => !gone.has(linkId(l.from, l.to))) });
                }}
                onWidth={setWidth}
              >
                {on && (
                  <>
                    <Panel position="top-right">
                      <Island className="isl-edit" role="toolbar" aria-label="编辑">
                        <IslandButton icon="image" label="选路页样式" collapsible aria-label="选路页样式" title="玩家挑下一章时看到的页面：卡片还是地图、标题、背景图" onClick={openLook} />
                        {walkButton}
                        <IslandSep />
                        {tools}
                      </Island>
                    </Panel>
                    <Panel position="bottom-left">{walking ? <WalkLegend missed={walk?.stops.some((s) => s.state === "missed") ?? false} /> : verdict}</Panel>
                    <Panel position="bottom-right">
                      <ViewIsland onFit={() => setFitKey((k) => k + 1)} />
                    </Panel>
                  </>
                )}
              </RouteStage>
              {!on && intro}
              {walking && docked && (
                <aside className="route-panel" aria-label="走一遍">
                  <header>
                    <div>
                      <h3>走一遍</h3>
                      <small>点哪章就当玩家去了哪章</small>
                    </div>
                    <button type="button" className="route-icon-btn framed" aria-label="不走了" onClick={toggleWalk}>
                      <IslandIcon name="close" size={16} />
                    </button>
                  </header>
                  {walkBody}
                  {walkFoot && <footer>{walkFoot}</footer>}
                </aside>
              )}
              {panel && docked && (
                <aside className="route-panel" aria-label={`${card!.title}的设置`}>
                  <header>
                    <div>
                      <h3>{card!.title}</h3>
                      <small>{stopSubtitle(stop!, card!)}</small>
                    </div>
                    <button type="button" className="route-icon-btn framed" aria-label="收起设置" onClick={() => setPicked(null)}>
                      <IslandIcon name="close" size={16} />
                    </button>
                  </header>
                  <StopPanel key={stop!.chapter} {...panel} />
                </aside>
              )}
            </ReactFlowProvider>
          )}
          {note && (
            <p className="route-note" role="status">
              {note}
            </p>
          )}
          {(draft.state === "failed" || draft.state === "conflict") && (
            <div className="graph-error" role="alert">
              {draft.state === "conflict" ? "这条路线在别处改过了，你刚才的改动还没存。" : `没有存上：${draft.error ?? "网络不通"}`}
              {draft.state === "conflict" ? (
                <>
                  <button type="button" onClick={() => void draft.settle("theirs")}>
                    换成最新的
                  </button>
                  <button type="button" onClick={() => void draft.settle("mine")}>
                    用我这份盖过去
                  </button>
                </>
              ) : (
                <button type="button" onClick={() => void draft.retry()}>
                  再存一次
                </button>
              )}
            </div>
          )}
        </ScrollThemeScope>
      </div>
      <SideSheet open={Boolean(panel) && !docked} title={card ? `${card.title} · ${stopSubtitle(stop!, card)}` : ""} guardChanges={false} onClose={() => setPicked(null)}>
        {panel && <StopPanel key={stop!.chapter} {...panel} />}
      </SideSheet>
      <SideSheet open={walking && !docked} title="走一遍" guardChanges={false} onClose={() => setWalkSteps(null)}>
        {walkBody}
        {walkFoot && <div className="route-sheet-foot">{walkFoot}</div>}
      </SideSheet>
      {startAt && walker && playdata.data && (
        <PlayFromDialog
          key={startAt}
          chapter={startAt}
          walker={walker}
          bundle={playdata.data}
          cards={cards}
          variables={project.variables}
          titleOf={titleOf}
          onPlay={(state) => play(state, chapterTitle(startAt), startAt)}
          onClose={() => setStartAt(null)}
        />
      )}
      {!docked && look}
      {exampleOpen && <RouteExample onClose={() => setExampleOpen(false)} />}
    </div>
  );
}

/** 走一遍时左下角:图上各种颜色是什么意思 */
function WalkLegend({ missed }: { missed: boolean }) {
  return (
    <div className="isl walk-legend">
      {(
        [
          ["visited", "去过"],
          ["open", "现在可以去"],
          ["lock", "条件没到"],
          ["far", missed ? "还没连到，或错过了" : "还没连到这里"],
        ] as const
      ).map(([tone, text]) => (
        <span key={tone}>
          <i className={tone} aria-hidden />
          {text}
        </span>
      ))}
    </div>
  );
}

const roundPoint = (p: { x: number; y: number }) => ({ x: Math.round(p.x), y: Math.round(p.y) });

function SaveState({ state }: { state: RouteSaveState }) {
  const ok = state === "saved";
  return (
    <span className={`isl-status ${ok ? "ok" : "warn"} route-save`} role="status" title={ok ? "已保存" : undefined}>
      {ok ? <IslandIcon name="check" size={16} /> : <i className="isl-dot" aria-hidden />}
      {ok ? <span className="collapsible-label">已保存</span> : state === "saving" ? "保存中…" : "没存上"}
    </span>
  );
}

/** 左下一句话:走不走得通。有问题时点开看每一处,点一处就打开那一章 */
function Verdict({
  problems,
  working,
  unsaved,
  broken,
  summary,
  pathsHref,
  playHref,
  onPick,
}: {
  problems: ReturnType<typeof routeProblems>;
  working: boolean;
  unsaved: boolean;
  broken: boolean;
  summary: ReturnType<typeof routeSummary>;
  pathsHref: string;
  playHref: string;
  onPick: (chapter: string) => void;
}) {
  const [open, setOpen] = useState(false);
  let tone: "ok" | "warn" | "" = "";
  let line: ReactNode;
  if (problems.length > 0)
    return (
      <div className="route-verdict-wrap">
        {open && (
          <ul className="route-problems">
            {problems.map((p) => (
              <li key={`${p.title}${p.detail}`}>
                <strong>{p.title}</strong>
                <span>{p.detail}</span>
                {p.target.kind === "route" && p.target.chapter && (
                  <button type="button" className="route-text-btn" onClick={() => p.target.kind === "route" && onPick(p.target.chapter!)}>
                    {p.action}
                  </button>
                )}
              </li>
            ))}
          </ul>
        )}
        <button type="button" className="isl route-verdict warn" aria-expanded={open} onClick={() => setOpen((v) => !v)}>
          <IslandIcon name="warning" size={16} />
          <span>
            有{countOf(problems.length, "处")}走不通<u>{open ? "收起" : problems.length === 1 ? "看是哪里" : "看是哪几处"}</u>
          </span>
        </button>
      </div>
    );
  if (unsaved) line = "存好以后再算走法";
  else if (working) line = "正在算走法…";
  else if (broken)
    line = (
      <>
        故事还没接完，先算不出走法 <Link href={playHref}>看差在哪</Link>
      </>
    );
  else if (summary) {
    tone = summary.allEnd ? "ok" : "warn";
    line = (
      <>
        {summary.orders === 1 ? `只有一种先后顺序，${summary.allEnd ? "" : "不一定"}能走到结局` : `${summary.orders} 种${summary.more ? "以上" : ""}先后顺序，${summary.allEnd ? "都能走到结局" : "有的走不到结局"}`} <Link href={pathsHref}>看路径表</Link>
      </>
    );
  } else
    line = (
      <>
        走法太多，没有全部算完 <Link href={pathsHref}>看路径表</Link>
      </>
    );
  return (
    <div className={`isl route-verdict ${tone}`} role="status">
      {tone && <IslandIcon name={tone === "ok" ? "check" : "warning"} size={16} />}
      <span>{line}</span>
    </div>
  );
}

/** 手机竖屏:一章一行,点开改;接线在每一章的「走完以后能去」里 */
function StopList({ route, cards, badges, bad, onPick }: { route: ChapterRoute; cards: ReadonlyMap<string, StopCard>; badges: ReadonlyMap<string, { lock?: string; open?: string }>; bad: ReadonlySet<string>; onPick: (chapter: string) => void }) {
  return (
    <ul className="route-list">
      {route.stops.map(({ chapter }) => {
        const card = cards.get(chapter)!;
        const badge = badges.get(chapter);
        const note = stopNote(card);
        return (
          <li key={chapter} className={bad.has(chapter) ? "bad" : undefined}>
            <button type="button" onClick={() => onPick(chapter)}>
              <span className="route-stop-pic">{card.pictureUrl ? <img src={card.pictureUrl} alt="" loading="lazy" /> : <IslandIcon name="image" size={20} />}</span>
              <span className="route-list-text">
                <strong>{card.title}</strong>
                <small className={note.warn ? "warn" : undefined}>{note.text}</small>
                {badge?.lock && (
                  <small className="lock">
                    <IslandIcon name="lock" size={12} /> {badge.lock}
                  </small>
                )}
                <small>{card.after.length ? `走完能去：${card.after.map((c) => cards.get(c)?.title).join("、")}` : card.ending ? "" : "走完还没有地方可去"}</small>
              </span>
              <IslandIcon name="next" size={16} />
            </button>
          </li>
        );
      })}
    </ul>
  );
}

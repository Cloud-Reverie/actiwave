"use client";
import { useMemo, useState } from "react";
import { choiceBefore, resumeVoyage, type MapSpot, type PlayBundle, type PlayStoryline, type Voyage } from "@actiwave/runtime-core";
import { chapterPercent, type ChapterCard } from "../chapters";
import { fill, useStrings, type PlayerStrings } from "../i18n";
import { useLayout } from "../layout";
import { layeredSpots, legVia, onPlane, walkedLegs, type Margins } from "../route-map";
import { useS } from "../styles-context";
import { scriptLang } from "../styles/tracking";
import { BitmapPlate, PlayerButton } from "./button";
import { ChipButton, useChipArt } from "./pack-art";
import { PlayerPanel } from "./panel";
import { ChartSeal, ChartSpot, ChartTag, RouteChart, useRouteChart, type ChartLine } from "./route-chart";
import { useSailing } from "./route-parts";

const MARGIN: Margins = { top: 120, right: 90, bottom: 90, left: 90 };
const MARGIN_COMPACT: Margins = { top: 84, right: 70, bottom: 60, left: 70 };
const MARGIN_PORTRAIT: Margins = { top: 30, right: 30, bottom: 30, left: 30 };

/** 回廊里的叫法：坐船出海的纹样包叫航线，别的叫路线 */
export function useRouteWords(t: PlayerStrings): { tab: string; list: string } {
  return useSailing() ? { tab: t.galVoyage, list: t.galVoyages } : { tab: t.galRoute, list: t.galRoutes };
}

/** 顶栏：章节列表 / 航线 */
export function GalleryTabs({ value, onChange }: { value: "list" | "route"; onChange: (tab: "list" | "route") => void }) {
  const s = useS();
  const t = useStrings();
  const chip = useChipArt();
  const words = useRouteWords(t);
  const tabs = [["list", t.galChapters], ["route", words.tab]] as const;
  return (
    <div style={s.galTabs} role="group" aria-label={t.gallery}>
      {tabs.map(([id, label]) => {
        const on = value === id;
        const rest = { "aria-pressed": on, "data-gallery-tab": id, onClick: () => onChange(id) };
        return chip ? (
          <ChipButton key={id} chip={chip} on={on} style={{ ...s.galTabArt, ...(on ? s.galTabArtOn : null) }} {...rest}>{label}</ChipButton>
        ) : (
          <button key={id} type="button" style={{ ...s.galPill, ...s.galPillBtn, ...(on ? s.galLineBtnActive : null) }} {...rest}>{label}</button>
        );
      })}
    </div>
  );
}

export interface GalleryRouteProps {
  bundle: PlayBundle;
  line: PlayStoryline;
  /** 章节列表的数据：进过没有、本章探索、结算 */
  cards: ChapterCard[];
  /** 这条线走过的几局，最近的在前 */
  voyages: Voyage[];
  /** 玩着的那一局 */
  run?: string;
  /** 竖屏手机：地图在上，走过的几局在下，点开一章从底部拉起 */
  portrait?: boolean;
  onOpen: (chapter: string) => void;
  onRecap: (card: ChapterCard) => void;
  /** 从这一局选去这一章的那次选路重来 */
  onPickAgain: (run: string, chapter: string) => void;
  /** 接着玩另一局 */
  onResume: (run: string) => void;
}

/**
 * 剧情回廊的路线图（ADR-097，设计稿「剧情回廊 · 航线」）：地图上每一章的探索，选中的一局画实线，别的几局画虚线。
 * 作者没配地图（卡片式，或没有底图）时按章节的先后排成示意图，画在回廊自己的背景上。
 */
export function GalleryRoute({ bundle, line, cards, voyages, run, portrait = false, onOpen, onRecap, onPickAgain, onResume }: GalleryRouteProps) {
  const s = useS();
  const t = useStrings();
  const { compact } = useLayout();
  const words = useRouteWords(t);
  const route = line.route!;
  const picture = useRouteChart(route.map);
  const [picked, setPicked] = useState<string | null>(null);
  const [runId, setRunId] = useState(voyages.find((v) => v.run === run)?.run ?? voyages[0]?.run);
  const voyage = voyages.find((v) => v.run === runId);

  const byId = new Map(cards.map((c) => [c.id, c]));
  const stops = route.stops.filter((x) => byId.has(x.chapter) && (route.map?.ahead !== false || byId.get(x.chapter)!.open));
  const spots = useMemo<Map<string, MapSpot>>(
    () => (picture ? new Map(route.stops.flatMap((x) => (x.spot ? [[x.chapter, x.spot] as const] : []))) : layeredSpots(route.stops.map((x) => x.chapter), route.links)),
    [picture, route],
  );
  const pictureOf = (c: ChapterCard) => route.stops.find((x) => x.chapter === c.id)?.pictureUrl ?? c.coverUrl;
  const legsOf = (v: Voyage) => walkedLegs(v.chapters, spots);
  const same = (a: { from: string; to: string }, b: { from: string; to: string }) => (a.from === b.from && a.to === b.to) || (a.from === b.to && a.to === b.from);
  const walked = voyage ? legsOf(voyage) : [];
  const others = voyages.filter((v) => v !== voyage).flatMap(legsOf).filter((l, i, all) => !walked.some((w) => same(w, l)) && all.findIndex((x) => same(x, l)) === i);
  // 示意图上把还没走过的去法也画出来，否则问号散着没有着落
  const ahead = picture ? [] : route.links.filter((l) => stops.some((x) => x.chapter === l.to) && byId.get(l.from)?.open && ![...walked, ...others].some((w) => same(w, l)));
  const toLine = (kind: ChartLine["kind"]) => ({ from, to }: { from: string; to: string }): ChartLine => ({ key: `${kind}:${from}>${to}`, from: spots.get(from)!, to: spots.get(to)!, via: picture ? legVia(route.map?.legs, from, to) : straight(spots.get(from)!, spots.get(to)!), kind });
  const lines = [...ahead.map(toLine("faint")), ...others.map(toLine("other")), ...walked.map(toLine("walked"))];

  const card = picked ? byId.get(picked) : undefined;
  const aside = stops.filter((x) => !spots.has(x.chapter) && byId.get(x.chapter)!.open);
  const size = portrait ? 44 : compact ? 58 : 68;
  const chart = (
    <RouteChart picture={picture} spots={stops.flatMap((x) => spots.get(x.chapter) ?? [])} margin={portrait ? MARGIN_PORTRAIT : compact ? MARGIN_COMPACT : MARGIN} lines={lines} onBlank={() => setPicked(null)}>
      {(plane, stage) =>
        stops.map((x) => {
          const spot = spots.get(x.chapter);
          const c = byId.get(x.chapter)!;
          if (!spot) return null;
          const at = onPlane(plane, spot);
          if (!c.open) {
            return (
              <ChartSpot key={x.chapter} at={at} z={2}>
                <span data-gallery-stop="locked" style={{ position: "absolute" }}>
                  <ChartSeal size={Math.round(size * 0.74)} mark="?" />
                </span>
              </ChartSpot>
            );
          }
          const pct = chapterPercent(c);
          return (
            <ChartSpot key={x.chapter} at={at} z={picked === c.id ? 5 : 3}>
              <button
                type="button"
                data-gallery-stop={c.id}
                style={{ ...s.chartHit, left: -size * (portrait ? 0.6 : 1), top: -size * 0.6, width: size * (portrait ? 1.2 : 2), height: size * (portrait ? 1.2 : 1.75) }}
                aria-label={`${c.title}${t.listSep}${fill(t.chapterExplore, { p: pct })}${c.here ? `${t.listSep}${t.youAreHere}` : ""}`}
                aria-expanded={picked === c.id}
                onClick={(e) => {
                  e.stopPropagation();
                  setPicked(c.id);
                }}
              >
                <span style={{ position: "absolute", left: size * (portrait ? 0.6 : 1), top: size * 0.6 }}>
                  <ChartSeal size={size} lit pictureUrl={pictureOf(c)} letter={c.title.slice(0, 1)} picked={picked === c.id} />
                  {portrait ? null : <ChartTag top={size / 2 - 1} on small room={{ left: at.x, right: stage.width - at.x }}>{compact ? c.title : `${c.title} · ${pct}%`}</ChartTag>}
                </span>
              </button>
            </ChartSpot>
          );
        })
      }
    </RouteChart>
  );
  const panel = card ? <ChapterPanel key={card.id} bundle={bundle} card={card} picture={pictureOf(card)} voyage={voyage} onOpen={onOpen} onRecap={onRecap} onPickAgain={onPickAgain} /> : null;
  const onBoard = aside.length ? (
    <>
      <p style={s.routeAsideTitle} lang={scriptLang(route.map?.aside ?? t.routeAside)}>{route.map?.aside ?? t.routeAside}</p>
      <div style={s.routeAsideList}>
        {aside.map((x) => {
          const c = byId.get(x.chapter)!;
          return (
            <PlayerPanel key={c.id} variant="card" as="button" data-gallery-stop={c.id} style={s.routeAsideItem} glassStyle={{ ...s.routeCardGlass, ...s.routeMapCardGlass }} bodyStyle={s.routeAsideBody} onClick={() => setPicked(c.id)}>
              {(p) => (
                <>
                  <span aria-hidden="true" style={p.routeAsidePicture}>{pictureOf(c) ? <img src={pictureOf(c)} alt="" draggable={false} style={p.routeImg} /> : c.title.slice(0, 1)}</span>
                  <span style={p.routeAsideText}>
                    <span style={p.routeAsideName} lang={scriptLang(c.title)}>{c.title}</span>
                    <span style={p.routeAsideNote}>{fill(t.chapterExplore, { p: chapterPercent(c) })}</span>
                  </span>
                </>
              )}
            </PlayerPanel>
          );
        })}
      </div>
    </>
  ) : null;
  const runs = voyages.length ? <Runs title={words.list} bundle={bundle} voyages={voyages} current={run} picked={runId} onPick={setRunId} onResume={onResume} portrait={portrait} /> : null;
  const kind = picture ? "map" : "plain";
  if (portrait) {
    return (
      <div style={{ ...s.galRoute, ...s.galRoutePortrait }} data-gallery-route={kind}>
        <div style={s.galRouteFrame}>{chart}</div>
        <div style={s.galRouteBelow}>
          {onBoard}
          {runs}
        </div>
        {panel ? (
          <>
            <div style={s.galDim} onClick={() => setPicked(null)} />
            <div style={s.galRouteDrawer}>{panel}</div>
          </>
        ) : null}
      </div>
    );
  }
  return (
    <div style={s.galRoute} data-gallery-route={kind}>
      {chart}
      <div aria-hidden="true" style={s.galRouteShade} />
      <div style={s.galRouteLeft}>{panel ?? onBoard}</div>
      {runs}
    </div>
  );
}

/** 示意图上两处直着连：弯折点放在正中 */
const straight = (a: MapSpot, b: MapSpot): MapSpot[] => [{ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }];

/** 点开一章：探索、看本章剧情、回看结算、从这次选路重来 */
function ChapterPanel({ bundle, card, picture, voyage, onOpen, onRecap, onPickAgain }: { bundle: PlayBundle; card: ChapterCard; picture?: string; voyage?: Voyage } & Pick<GalleryRouteProps, "onOpen" | "onRecap" | "onPickAgain">) {
  const s = useS();
  const t = useStrings();
  const pct = chapterPercent(card);
  const before = voyage?.chapters[voyage.chapters.indexOf(card.id) - 1];
  const again = useMemo(() => (voyage ? choiceBefore(voyage, card.id, bundle) : null), [voyage, card.id, bundle]);
  return (
    <PlayerPanel variant="card" role="dialog" aria-label={card.title} style={s.galRouteCard} glassStyle={{ ...s.routeCardGlass, ...s.routeMapCardGlass }} bodyStyle={s.galRouteCardBody} data-gallery-chapter={card.id}>
      {(p) => (
        <>
          <div style={p.galRoutePicture}>{picture ? <img src={picture} alt="" draggable={false} style={p.routeImg} /> : <span aria-hidden="true" style={p.routeNoImg}>{card.title.slice(0, 1)}</span>}</div>
          <div style={p.galRouteText}>
            <div style={p.galRouteHead}>
              <h2 style={p.routeName} lang={scriptLang(card.title)}>{card.title}</h2>
              <span style={p.galRoutePct}>{fill(t.chapterExplore, { p: pct })}</span>
            </div>
            <span aria-hidden="true" style={p.galRouteBar}>
              <span style={{ ...p.galRouteBarFill, width: `${pct}%` }} />
            </span>
            <div style={p.galRoutePair}>
              <PlayerButton state="normal" roundedStyle={{ ...p.menuBtn, ...p.galRouteBtnRounded }} shapedStyle={p.galRouteBtn!} data-chapter-open="" onClick={() => onOpen(card.id)}>{t.galChapterStory}</PlayerButton>
              {card.recap ? <PlayerButton state="normal" roundedStyle={{ ...p.menuBtn, ...p.galRouteBtnRounded }} shapedStyle={p.galRouteBtn!} data-chapter-recap="" onClick={() => onRecap(card)}>{t.galRecapShort}</PlayerButton> : null}
            </div>
            {again && before ? (
              <>
                <PlayerButton state="primary" roundedStyle={{ ...p.menuBtn, ...p.primaryBtn, ...p.galRouteAgainRounded }} shapedStyle={p.galRouteAgain!} data-pick-again="" onClick={() => onPickAgain(voyage!.run, card.id)}>{t.galPickAgain}</PlayerButton>
                <p style={p.galRouteNote}>{fill(t.galPickAgainNote, { name: chapterTitle(bundle, before) })}</p>
              </>
            ) : null}
          </div>
        </>
      )}
    </PlayerPanel>
  );
}

const chapterTitle = (bundle: PlayBundle, id: string) => bundle.chapters?.find((c) => c.id === id)?.title ?? "";

/** 走过的几局：点一局看它的路线；停在半路的另一局可以接着玩 */
function Runs({ title, bundle, voyages, current, picked, portrait, onPick, onResume }: { title: string; portrait: boolean; bundle: PlayBundle; voyages: Voyage[]; current?: string; picked?: string; onPick: (run: string) => void; onResume: (run: string) => void }) {
  const s = useS();
  const t = useStrings();
  const { compact } = useLayout();
  const chip = useChipArt();
  const past = voyages.filter((v) => v.run !== current);
  const label = (v: Voyage) => (v.run === current ? t.runNow : v === past[0] ? t.runLast : t.runOlder);
  const sel = voyages.find((v) => v.run === picked);
  const resumable = useMemo(() => !!sel && sel.run !== current && !!resumeVoyage(sel, bundle), [sel, current, bundle]);
  return (
    <section aria-label={title} style={{ ...s.galRuns, ...(portrait ? s.galRunsPortrait : null) }}>
      {/* 手机横屏矮，标题让给地图 */}
      {compact && !portrait ? null : <p style={s.routeAsideTitle}>{title}</p>}
      <div style={s.galRunList}>
        {voyages.map((v) => {
          const on = v.run === picked;
          const end = v.ending ? fill(t.runEnding, { name: bundle.shots[v.ending]?.title ?? t.endingFallback }) : fill(t.runAt, { name: chapterTitle(bundle, v.chapters.at(-1)!) });
          return (
            <button key={v.run} type="button" aria-pressed={on} data-gallery-run={v.run === current ? "now" : "past"} style={{ ...s.galRun, ...(chip ? s.galRunArt : on ? s.galRunOn : null) }} onClick={() => onPick(v.run)}>
              {chip ? <BitmapPlate geo={{ url: on ? chip[1].active : chip[1].normal, size: chip[0].size, slice: chip[0].slice }} h={compact ? 50 : 58} locked={false} /> : null}
              <span style={{ ...s.galRunWhen, ...(on ? s.galRunWhenOn : null) }}>{`${label(v)}　${end}`}</span>
              <span style={s.galRunPath}>{v.chapters.map((c) => chapterTitle(bundle, c)).join(" → ")}</span>
            </button>
          );
        })}
      </div>
      {resumable ? (
        <div style={s.galResume}>
          <PlayerButton state="primary" roundedStyle={{ ...s.menuBtn, ...s.primaryBtn, ...s.galRouteAgainRounded }} shapedStyle={s.galRouteAgain!} data-run-resume="" onClick={() => onResume(sel!.run)}>{t.runResume}</PlayerButton>
        </div>
      ) : null}
    </section>
  );
}

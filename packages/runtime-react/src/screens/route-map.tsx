"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import type { MapSpot, RouteStopView } from "@actiwave/runtime-core";
import { fill, useStrings } from "../i18n";
import { useIsPreview, useLayout } from "../layout";
import { cardBox, legVia, MAP_MARGIN, MAP_MARGIN_COMPACT, onPlane, walkedLegs, type Size } from "../route-map";
import { useS } from "../styles-context";
import { scriptLang } from "../styles/tracking";
import { PlayerButton } from "./button";
import { useOptionKeys } from "./keys";
import { CloseGlyph } from "./pack-art";
import { PlayerPanel } from "./panel";
import { ChartCaption, ChartGem, ChartSeal, ChartSpot, ChartTag, ChartVessel, RouteChart, useBox, type ChartLine } from "./route-chart";
import { LockIcon, OneWayDialog, RouteNav, useGoText, type RouteScreenProps } from "./route-parts";
import { useRoundArt } from "./title";

/** 手机上介绍卡占右边多宽 */
const SHEET = 330;
/** 船走过去的时间 */
const SAIL_MS = 1500;
/** 角落里最多连走过的、去不了的一起列几处；再多就只列还能去的和锁着的 */
const ASIDE_ALL = 2;

export interface RouteLinkSample {
  from: string;
  to: string;
  walked?: boolean;
}

type Placed = RouteStopView & { spot: MapSpot };
const placed = (s: RouteStopView): s is Placed => !!s.spot;

/** 为什么去不了 */
const useWhy = () => {
  const t = useStrings();
  return (stop: RouteStopView) => stop.hint ?? (stop.short ? fill(t.routeShort, { n: stop.short }) : t.routeLocked);
};

/**
 * 地图式选路页（ADR-097，设计稿「选路页 · 航海图」）：能去的地方亮着，点开看介绍再出发；
 * 走过的路画成实线，从现在的位置到能去的地方是虚线；没放上图的收在左下角。
 * 还没连到的地方只画「?」，这一局去不了的划掉。
 */
export function RouteMapScreen({ cmd, chart, links, onPick, onGallery, onSettings, onMenu, suspended = false }: RouteScreenProps & {
  chart: string;
  /** 创作端摆地点时：每一条线都画出来，walked 的画成走过的样子 */
  links?: RouteLinkSample[];
}) {
  const s = useS();
  const t = useStrings();
  const { compact } = useLayout();
  const preview = useIsPreview();
  const { go, anyway } = useGoText(t);
  const [picked, setPicked] = useState<string | null>(null);
  const [asking, setAsking] = useState<RouteStopView | null>(null);
  const [sailing, setSailing] = useState<Placed | null>(null);
  const root = useRef<HTMLDivElement | null>(null);
  const card = useRef<HTMLElement | null>(null);
  const idle = useRef<HTMLDivElement | null>(null);
  const path = useRef<SVGPathElement | null>(null);
  const ship = useRef<HTMLDivElement | null>(null);

  const map = cmd.map ?? {};
  const stops = cmd.stops.filter(placed);
  const spots = new Map(stops.map((x) => [x.chapter, x.spot]));
  const here = stops.find((x) => x.chapter === cmd.walked.filter((w) => spots.has(w.chapter)).at(-1)?.chapter);
  const stop = cmd.stops.find((x) => x.chapter === picked);
  const lineTo = (x: Placed, kind: ChartLine["kind"]): ChartLine => ({ key: `to:${x.chapter}`, from: here!.spot, to: x.spot, via: legVia(map.legs, here!.chapter, x.chapter), kind });
  const lines: ChartLine[] = [
    ...(links ?? []).flatMap(({ from, to, walked }): ChartLine[] => (spots.has(from) && spots.has(to) ? [{ key: `link:${from}>${to}`, from: spots.get(from)!, to: spots.get(to)!, via: legVia(map.legs, from, to), kind: walked ? "walked" : "open" }] : [])),
    ...(here && !sailing ? stops.filter((x) => x.state === "open").map((x) => lineTo(x, picked && spots.has(picked) && picked !== x.chapter ? "faint" : "open")) : []),
    ...(map.trail === false ? [] : walkedLegs(cmd.walked.map((w) => w.chapter), spots).map(({ from, to }, i): ChartLine => ({ key: `walked:${i}`, from: spots.get(from)!, to: spots.get(to)!, via: legVia(map.legs, from, to), kind: "walked" }))),
  ];

  const close = useCallback(() => {
    setPicked((cur) => {
      if (cur) root.current?.querySelector<HTMLElement>(`[data-route-stop="${CSS.escape(cur)}"]`)?.focus();
      return null;
    });
  }, []);
  useOptionKeys(asking || suspended || sailing ? idle : stop ? card : root);
  useEffect(() => {
    if (preview || !picked) return;
    card.current?.querySelector<HTMLElement>("[data-route-go], button")?.focus();
    if (asking || suspended) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.stopPropagation();
      close();
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [preview, picked, asking, suspended, close]);

  /** 出发：图上的地方先把船开过去，再进这一章 */
  const leave = (x: RouteStopView) => {
    setAsking(null);
    if (!here || !placed(x) || window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) return onPick(x.chapter);
    setPicked(null);
    setSailing(x);
  };
  const arrive = useRef(onPick);
  arrive.current = onPick;
  useEffect(() => {
    if (!sailing) return;
    const line = path.current;
    const total = line?.getTotalLength() ?? 0;
    const box = line?.ownerSVGElement;
    const began = performance.now();
    let frame = 0;
    const step = (now: number) => {
      const k = Math.min(1, (now - began) / SAIL_MS);
      const eased = k < 0.5 ? 2 * k * k : 1 - (-2 * k + 2) ** 2 / 2;
      if (line && box) {
        line.style.strokeDashoffset = String(1 - eased);
        const p = line.getPointAtLength(total * eased);
        if (ship.current) {
          ship.current.style.left = `${box.clientLeft + parseFloat(box.style.left) + (p.x / box.viewBox.baseVal.width) * parseFloat(box.style.width)}px`;
          ship.current.style.top = `${parseFloat(box.style.top) + (p.y / box.viewBox.baseVal.height) * parseFloat(box.style.height)}px`;
        }
      }
      if (k < 1) frame = requestAnimationFrame(step);
      else arrive.current(sailing.chapter);
    };
    frame = requestAnimationFrame(step);
    return () => cancelAnimationFrame(frame);
  }, [sailing]);

  const titles = new Map(cmd.stops.flatMap((x) => (x.title ? [[x.chapter, x.title] as const] : [])));
  const from = cmd.walked.find((w) => w.chapter === cmd.from)?.title ?? cmd.walked.at(-1)?.title;
  const title = cmd.title ?? t.routeTitle;
  const sheet = compact && !!stop;
  return (
    <div role="region" aria-label={title} style={{ ...s.layer, ...s.routeMapLayer }} data-route={cmd.storylineId} data-route-look="map">
      <div ref={root} style={s.routeMapStage}>
        <RouteChart
          picture={chart}
          spots={stops.map((x) => x.spot)}
          margin={compact ? MAP_MARGIN_COMPACT : MAP_MARGIN}
          lines={lines}
          sail={sailing && here ? { line: lineTo(sailing, "open"), path } : undefined}
          covered={sheet ? SHEET : 0}
          keep={stop?.spot}
          onBlank={close}
        >
          {(plane, stage) => (
            <>
              {stops.map((x) => (
                <MapStop
                  key={x.chapter}
                  stop={x}
                  at={onPlane(plane, x.spot)}
                  width={stage.width}
                  here={x === here ? (map.here ?? t.youAreHere) : undefined}
                  sailing={sailing ? { left: sailing.spot.x < here!.spot.x } : undefined}
                  shipRef={ship}
                  hidden={map.ahead === false}
                  picked={picked === x.chapter}
                  onPick={() => setPicked(x.chapter)}
                />
              ))}
              {stop && !compact ? <StopCard cardRef={card} stop={stop} stage={stage} at={stop.spot ? onPlane(plane, stop.spot) : undefined} others={stops.filter((x) => x !== stop && (x === here || x.title)).map((x) => onPlane(plane, x.spot))} go={stop.spot ? go : t.routeEnter} onClose={close} onGo={() => (stop.closes ? setAsking(stop) : leave(stop))} /> : null}
            </>
          )}
        </RouteChart>
        <div aria-hidden="true" style={s.routeMapShade} />
        <header style={s.routeMapHead}>
          {from ? <p style={s.routeKicker}>{fill(t.routeAfter, { name: from })}</p> : null}
          <h1 style={{ ...s.routeTitle, ...s.routeMapTitle }} lang={scriptLang(title)}>{title}</h1>
        </header>
        <Aside stops={cmd.stops.filter((x) => !x.spot)} title={map.aside} picked={picked} onPick={setPicked} />
        {sheet ? null : <RouteNav onGallery={onGallery} onSettings={onSettings} onMenu={onMenu} />}
      </div>
      {sheet ? <StopCard cardRef={card} stop={stop} go={stop.spot ? go : t.routeEnter} onClose={close} onGo={() => (stop.closes ? setAsking(stop) : leave(stop))} /> : null}
      {asking ? <OneWayDialog stop={asking} titles={titles} anyway={anyway} onCancel={() => setAsking(null)} onGo={() => leave(asking)} /> : null}
    </div>
  );
}

/** 图上的一处 */
function MapStop({ stop, at, width, here, sailing, shipRef, hidden, picked, onPick }: {
  stop: Placed;
  at: { x: number; y: number };
  /** 画面多宽：名字靠边时往里挪 */
  width: number;
  /** 玩家在这里：船下面写的字 */
  here?: string;
  sailing?: { left: boolean };
  shipRef: React.Ref<HTMLDivElement>;
  /** 作者不想让没连到的地方露出来 */
  hidden: boolean;
  picked: boolean;
  onPick: () => void;
}) {
  const s = useS();
  const t = useStrings();
  const { compact } = useLayout();
  const why = useWhy();
  const title = stop.title;
  const data = { "data-route-stop": stop.chapter, "data-route-state": stop.state };
  const size = compact ? 80 : 96;
  const room = { left: at.x, right: width - at.x };
  if (here) {
    return (
      <>
        <ChartSpot at={at} z={4}>
          <span {...data} style={{ position: "absolute" }}>
            {sailing ? <ChartGem /> : null}
            {title ? <ChartCaption room={room} top={compact ? 15 : 21} name={title} note={compact || sailing ? undefined : here} /> : null}
          </span>
        </ChartSpot>
        <ChartSpot at={at} z={5} spotRef={shipRef}>
          <ChartVessel flip={sailing?.left} />
        </ChartSpot>
      </>
    );
  }
  if (stop.state === "visited") {
    return (
      <ChartSpot at={at} z={2}>
        <span {...data} style={{ position: "absolute" }}>
          <ChartGem />
          {title ? <ChartCaption room={room} top={compact ? 12 : 17} name={title} note={t.routeBeen} past /> : null}
        </span>
      </ChartSpot>
    );
  }
  if (stop.state === "ahead" || !title) {
    return hidden ? null : (
      <ChartSpot at={at} z={2}>
        <span {...data} style={{ position: "absolute" }}>
          <ChartSeal size={compact ? 46 : 54} mark="?" />
        </span>
      </ChartSpot>
    );
  }
  if (stop.state === "missed") {
    return (
      <ChartSpot at={at} z={2}>
        <span {...data} style={{ position: "absolute" }}>
          <ChartSeal size={compact ? 40 : 48} mark="shut" />
          <ChartCaption room={room} top={compact ? 21 : 26} name={title} note={t.routeShut} struck />
        </span>
      </ChartSpot>
    );
  }
  const open = stop.state === "open";
  return (
    <ChartSpot at={at} z={picked ? 6 : 3}>
      <button
        type="button"
        {...data}
        style={{ ...s.chartHit, left: -size * 0.875, top: -size * 0.6, width: size * 1.75, height: size * 1.5 }}
        aria-label={open ? title : `${title}${t.listSep}${why(stop)}`}
        aria-expanded={picked}
        disabled={!!sailing}
        onClick={(e) => {
          e.stopPropagation();
          onPick();
        }}
      >
        <span style={{ position: "absolute", left: size * 0.875, top: size * 0.6 }}>
          <ChartSeal size={size} lit={open} glow={open && !sailing} pictureUrl={stop.pictureUrl} letter={title.slice(0, 1)} mark={open ? undefined : "lock"} picked={picked} />
          <ChartTag top={size / 2 - 3} on={open} room={room}>{title}</ChartTag>
        </span>
      </button>
    </ChartSpot>
  );
}

/** 点开一处：图、名字、一句话、出发。电脑上浮在地点旁边，手机上占右边 */
function StopCard({ stop, stage, at, others, go, onClose, onGo, cardRef }: {
  stop: RouteStopView;
  /** 有 = 电脑上，按地点摆；没有 = 手机，贴右边 */
  stage?: Size;
  at?: { x: number; y: number };
  /** 图上别的地方：卡尽量不挡住它们 */
  others?: Array<{ x: number; y: number }>;
  go: string;
  onClose: () => void;
  onGo: () => void;
  cardRef: React.RefObject<HTMLElement | null>;
}) {
  const s = useS();
  const t = useStrings();
  const why = useWhy()(stop);
  const round = useRoundArt();
  const size = useBox(cardRef, { width: 332, height: 372 });
  const title = stop.title ?? "";
  // 没放上图的一处：卡放在角落那一列的上面
  const where = !stage ? s.routeSheet : { ...s.routeMapCard, ...(at ? cardBox(stage, at, size, 70, { top: 112, right: 24, bottom: 24, left: 24 }, others) : { left: 40, top: Math.max(24, stage.height - 190 - size.height) }) };
  return (
    <PlayerPanel
      ref={cardRef}
      variant="card"
      role="dialog"
      aria-label={title}
      style={where}
      glassStyle={{ ...s.routeCardGlass, ...s.routeMapCardGlass, ...(stage ? null : s.routeSheetGlass) }}
      bodyStyle={s.routeMapCardBody}
      data-route-card={stop.chapter}
      onClick={(e) => e.stopPropagation()}
    >
      {(p) => (
        <>
          <div style={p.routeMapPicture}>
            {stop.pictureUrl ? <img src={stop.pictureUrl} alt="" draggable={false} style={{ ...p.routeImg, ...(stop.state === "open" ? null : p.routeImgLocked) }} /> : <span aria-hidden="true" style={p.routeNoImg}>{title.slice(0, 1)}</span>}
            {stop.closes ? <span style={p.routeBadge} data-route-oneway="">{t.routeOneWay}</span> : null}
            <button type="button" aria-label={t.close} title={t.close} style={{ ...p.routeMapClose, ...(round ? { background: `url("${round.normal}") center / 100% 100% no-repeat`, border: 0 } : null) }} onClick={onClose}>
              <CloseGlyph />
            </button>
          </div>
          <div style={p.routeMapText}>
            <h2 style={p.routeName} lang={scriptLang(title)}>{title}</h2>
            {stop.teaser ? <p style={p.routeTeaser} lang={scriptLang(stop.teaser)}>{stop.teaser}</p> : null}
            <div style={p.routeFoot}>
              {stop.state === "open" ? (
                <PlayerButton state="primary" roundedStyle={{ ...p.menuBtn, ...p.primaryBtn, ...p.routeGoRounded }} shapedStyle={p.routeGo!} aria-label={`${go}${t.colon}${title}`} data-route-go="" onClick={onGo}>
                  {go}
                </PlayerButton>
              ) : (
                <span style={p.routeWhy} data-route-why="" lang={scriptLang(why)}>
                  <LockIcon />
                  {why}
                </span>
              )}
            </div>
          </div>
        </>
      )}
    </PlayerPanel>
  );
}

/** 没放上图的几处，收在左下角：能去的在前，点开看介绍 */
function Aside({ stops, title, picked, onPick }: { stops: RouteStopView[]; title?: string; picked: string | null; onPick: (chapter: string) => void }) {
  const s = useS();
  const t = useStrings();
  const why = useWhy();
  const named = stops.filter((x) => x.title && x.state !== "ahead");
  const order: RouteStopView["state"][] = named.length > ASIDE_ALL ? ["open", "locked"] : ["open", "locked", "visited", "missed"];
  const list = order.flatMap((state) => named.filter((x) => x.state === state));
  if (list.length === 0) return null;
  return (
    <section aria-label={title ?? t.routeAside} style={s.routeAside}>
      <p style={s.routeAsideTitle} lang={scriptLang(title ?? t.routeAside)}>{title ?? t.routeAside}</p>
      <div style={s.routeAsideList}>
        {list.map((x) => {
          const open = x.state === "open";
          const note = open ? t.routeAsideOpen : x.state === "locked" ? why(x) : x.state === "visited" ? t.routeBeen : t.routeShut;
          return (
            <PlayerPanel
              key={x.chapter}
              variant="card"
              as="button"
              style={{ ...s.routeAsideItem, ...(open ? s.routeAsideOpen : null) }}
              glassStyle={{ ...s.routeCardGlass, ...s.routeMapCardGlass }}
              bodyStyle={s.routeAsideBody}
              data-route-stop={x.chapter}
              data-route-state={x.state}
              aria-expanded={picked === x.chapter}
              onClick={() => onPick(x.chapter)}
              {...(open || x.state === "locked" ? {} : { disabled: true })}
            >
              {(p) => (
                <>
                  <span aria-hidden="true" style={p.routeAsidePicture}>
                    {x.pictureUrl ? <img src={x.pictureUrl} alt="" draggable={false} style={{ ...p.routeImg, ...(open ? null : x.state === "visited" ? p.routeImgSeen : p.routeImgLocked) }} /> : x.title!.slice(0, 1)}
                  </span>
                  <span style={p.routeAsideText}>
                    <span style={{ ...p.routeAsideName, ...(open ? null : p.routeNameLocked) }} lang={scriptLang(x.title!)}>{x.state === "missed" ? <s>{x.title}</s> : x.title}</span>
                    <span style={{ ...p.routeAsideNote, ...(open ? p.routeAsideNoteOpen : null) }} lang={scriptLang(note)}>
                      {x.state === "locked" ? <LockIcon /> : null}
                      {note}
                    </span>
                  </span>
                </>
              )}
            </PlayerPanel>
          );
        })}
      </div>
    </section>
  );
}

"use client";

/**
 * 盖在地图预览上的把手(ADR-097):拖一处换位置,拖线上的圆点改弯度。
 * 拖的过程只画出来,松手才算一次改动;方向键微调,Shift 走大步。
 */
import { useState, type KeyboardEvent, type PointerEvent as ReactPointerEvent } from "react";
import { legMiddles, legPath, MAP_H, MAP_W, onPlane, type Box } from "@actiwave/runtime-react/route-map";
import type { ChapterRoute, MapSpot } from "@actiwave/dsl";
import { IslandIcon } from "@/components/icons";
import { MAX_BENDS, bends, mapLinks, withBends, withSpot } from "./route-look";
import type { StopCard } from "./route-view";

export type MapPick = { stop: string } | { leg: { from: string; to: string } };

/** 圆章在 1280 宽的画面上的大小 */
const SEAL = 96;
const STEP = 0.004;
const FAR = 0.02;
const MOVED = 3;

export function MapHandles({ plane, route, cards, picked, onPick, onDrag, onChange }: {
  plane: Box;
  route: ChapterRoute;
  cards: ReadonlyMap<string, StopCard>;
  picked: MapPick | null;
  onPick: (next: MapPick | null) => void;
  /** 正在拖:这一刻的样子;null = 松手了 */
  onDrag: (next: ChapterRoute | null) => void;
  onChange: (next: ChapterRoute, key?: string) => void;
}) {
  /** 拖过一次就不用再教了 */
  const [learned, setLearned] = useState(false);
  const inside = (p: MapSpot): MapSpot => ({ x: Math.max(0.02, Math.min(0.98, p.x)), y: Math.max(0.02, Math.min(0.98, p.y)) });
  const grab = (e: ReactPointerEvent, from: MapSpot, put: (p: MapSpot) => ChapterRoute) => {
    if (e.button !== 0) return;
    const start = { x: e.clientX, y: e.clientY };
    let next: ChapterRoute | null = null;
    const move = (ev: PointerEvent) => {
      const [dx, dy] = [ev.clientX - start.x, ev.clientY - start.y];
      if (!next && Math.hypot(dx, dy) < MOVED) return;
      next = put(inside({ x: from.x + dx / plane.width, y: from.y + dy / plane.height }));
      onDrag(next);
    };
    const stop = (ev: PointerEvent) => {
      for (const [name, fn] of [["pointermove", move], ["pointerup", stop], ["pointercancel", stop]] as const) window.removeEventListener(name, fn);
      onDrag(null);
      if (!next || ev.type !== "pointerup") return;
      setLearned(true);
      onChange(next);
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", stop);
    window.addEventListener("pointercancel", stop);
  };
  const nudge = (e: KeyboardEvent, from: MapSpot, put: (p: MapSpot) => ChapterRoute, key: string) => {
    const by = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key];
    if (!by) return;
    e.preventDefault();
    const step = e.shiftKey ? FAR : STEP;
    onChange(put(inside({ x: from.x + by[0]! * step, y: from.y + (by[1]! * step * MAP_W) / MAP_H })), key);
  };

  const spots = new Map(route.stops.flatMap((s) => (s.spot ? [[s.chapter, s.spot] as const] : [])));
  const links = mapLinks(route);
  const leg = picked && "leg" in picked ? picked.leg : null;
  const place = (p: MapSpot) => {
    const { x, y } = onPlane(plane, p);
    return { left: x, top: y };
  };
  const size = Math.max(44, (SEAL * plane.width) / MAP_W + 8);
  const name = (c: string) => cards.get(c)?.title ?? "";

  return (
    <div className="route-map-over" onPointerDown={(e) => e.target === e.currentTarget && onPick(null)}>
      <svg viewBox={`0 0 ${MAP_W} ${MAP_H}`} preserveAspectRatio="none" style={{ left: plane.left, top: plane.top, width: plane.width, height: plane.height }}>
        {links.map((l) => {
          const on = leg?.from === l.from && leg.to === l.to;
          return <path key={`${l.from}>${l.to}`} className={on ? "on" : undefined} vectorEffect="non-scaling-stroke" d={legPath(spots.get(l.from)!, spots.get(l.to)!, bends(route, l.from, l.to))} onPointerDown={() => onPick({ leg: l })} />;
        })}
      </svg>
      {links.map((l) => {
        const via = bends(route, l.from, l.to);
        const on = leg?.from === l.from && leg.to === l.to;
        const put = (i: number, drop: 0 | 1) => (p: MapSpot) => withBends(route, l.from, l.to, [...via.slice(0, i), p, ...via.slice(i + drop)]);
        const between = on && via.length < MAX_BENDS ? legMiddles([spots.get(l.from)!, ...via, spots.get(l.to)!]) : [];
        const own = route.map?.legs?.some((x) => (x.from === l.from && x.to === l.to) || (x.from === l.to && x.to === l.from));
        const label = `「${name(l.from)}」到「${name(l.to)}」的线`;
        return (
          <div key={`${l.from}>${l.to}`}>
            {between.map((p, i) => (
              <button key={`new:${i}`} type="button" className="route-map-bend new" style={place(p)} aria-label={`${label}：在这里再加一个弯`} onPointerDown={(e) => grab(e, p, put(i, 0))} onKeyDown={(e) => nudge(e, p, put(i, 0), "")} />
            ))}
            {via.map((p, i) => (
              <button
                key={i}
                type="button"
                className={`route-map-bend${on ? " on" : ""}`}
                style={place(p)}
                aria-label={`${label}：拖动改弯度`}
                onPointerDown={(e) => {
                  onPick({ leg: l });
                  grab(e, p, put(i, 1));
                }}
                onClick={() => onPick({ leg: l })}
                onKeyDown={(e) => {
                  if (own && (e.key === "Delete" || e.key === "Backspace")) onChange(withBends(route, l.from, l.to, via.filter((_, k) => k !== i)));
                  else nudge(e, p, put(i, 1), `bend:${l.from}>${l.to}:${i}`);
                }}
              />
            ))}
            {on && (own || !learned) && (
              <span className="route-map-tip" style={tipAt(plane, via[Math.floor((via.length - 1) / 2)]!, 20)}>
                {!learned && "拖圆点改弯度"}
                {own && (
                  <button type="button" onClick={() => onChange(withBends(route, l.from, l.to, []))}>
                    恢复原样
                  </button>
                )}
              </span>
            )}
          </div>
        );
      })}
      {route.stops.map((s) => {
        if (!s.spot) return null;
        const at = s.spot;
        const on = picked !== null && "stop" in picked && picked.stop === s.chapter;
        const put = (p: MapSpot) => withSpot(route, s.chapter, p);
        return (
          <div key={s.chapter}>
            <button
              type="button"
              className={`route-map-place${on ? " on" : ""}`}
              style={{ ...place(at), width: size, height: size }}
              aria-label={`${name(s.chapter)}：拖动换位置`}
              aria-pressed={on}
              onPointerDown={(e) => {
                onPick({ stop: s.chapter });
                grab(e, at, put);
              }}
              onClick={() => onPick({ stop: s.chapter })}
              onKeyDown={(e) => nudge(e, at, put, `spot:${s.chapter}`)}
            />
            {on && !learned && (
              <span className="route-map-tip" style={tipAt(plane, at, size / 2 + (40 * plane.width) / MAP_W)}>
                <IslandIcon name="move" size={14} />
                拖到想要的位置
              </span>
            )}
          </div>
        );
      })}
    </div>
  );
}

/** 说明放在下面;太靠下时放到上面 */
function tipAt(plane: Box, p: MapSpot, gap: number) {
  const { x, y } = onPlane(plane, p);
  const low = p.y > 0.78;
  return { left: x, top: low ? y - gap : y + gap, transform: `translate(${p.x < 0.12 ? "0" : p.x > 0.88 ? "-100%" : "-50%"}, ${low ? "-100%" : "0"})` };
}

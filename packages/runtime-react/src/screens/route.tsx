"use client";
import { useCallback, useRef, useState } from "react";
import type { RouteStopView } from "@actiwave/runtime-core";
import { fill, useStrings } from "../i18n";
import { useLayout } from "../layout";
import { useS } from "../styles-context";
import { scriptLang } from "../styles/tracking";
import { PlayerButton } from "./button";
import { useEntrance, useOptionKeys } from "./keys";
import { PageBackdrop } from "./page-backdrop";
import { PlayerPanel } from "./panel";
import { useRouteChart } from "./route-chart";
import { RouteMapScreen } from "./route-map";
import { LockIcon, OneWayDialog, RouteGem, RouteNav, useGoText, usePreload, type RouteScreenProps } from "./route-parts";

/** 选路页（ADR-097）：作者选了地图、而且有底图可用时画成地图，否则是一排卡片 */
export function RouteScreen(props: RouteScreenProps) {
  const chart = useRouteChart(props.cmd.map);
  usePreload(props.preload);
  return chart ? <RouteMapScreen {...props} chart={chart} /> : <RouteCards {...props} />;
}

/** 一处去处：图、名字、一句话；能去的有按钮，锁着的说为什么 */
function StopCard({ stop, go, hot, dim, onHot, onPick }: { stop: RouteStopView; go: string; hot: boolean; dim: boolean; onHot: (on: boolean) => void; onPick: () => void }) {
  const s = useS();
  const t = useStrings();
  const open = stop.state === "open";
  const title = stop.title ?? "";
  const why = stop.hint ?? (stop.short ? fill(t.routeShort, { n: stop.short }) : t.routeLocked);
  return (
    <div
      role="listitem"
      data-route-stop={stop.chapter}
      data-route-state={stop.state}
      style={{ ...s.routeSlot, ...(open ? s.routeSlotOpen : null), ...(open && hot ? s.routeSlotHot : null) }}
      onMouseEnter={() => onHot(true)}
      onMouseLeave={() => onHot(false)}
      onFocus={() => onHot(true)}
      onBlur={() => onHot(false)}
      onClick={open ? onPick : undefined}
    >
      <PlayerPanel variant="card" style={s.routeCard} glassStyle={s.routeCardGlass} bodyStyle={s.routeCardBody}>
        {(p) => (
          <>
            <div style={p.routePicture}>
              {stop.pictureUrl ? (
                <img src={stop.pictureUrl} alt="" draggable={false} style={{ ...p.routeImg, ...(open ? null : p.routeImgLocked) }} />
              ) : (
                <span aria-hidden="true" style={p.routeNoImg}>{title.slice(0, 1)}</span>
              )}
              {stop.closes ? (
                <span style={p.routeBadge} data-route-oneway="">
                  {t.routeOneWay}
                </span>
              ) : null}
            </div>
            <div style={p.routeText}>
              <h2 style={{ ...p.routeName, ...(open ? null : p.routeNameLocked) }} lang={scriptLang(title)}>{title}</h2>
              {stop.teaser ? <p style={p.routeTeaser} lang={scriptLang(stop.teaser)}>{stop.teaser}</p> : null}
              <div style={p.routeFoot}>
                {open ? (
                  <PlayerButton
                    state={dim ? "normal" : "primary"}
                    roundedStyle={{ ...p.menuBtn, ...p.primaryBtn, ...p.routeGoRounded, ...(dim ? p.routeGoDim : null) }}
                    shapedStyle={p.routeGo!}
                    aria-label={`${go}${t.colon}${title}`}
                    onClick={(e) => {
                      e.stopPropagation();
                      onPick();
                    }}
                  >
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
    </div>
  );
}

/** 底部只写最近走过的几处，免得一长串把卡片挤走 */
const WALKED_SHOWN = 4;

/**
 * 卡片式（设计稿「选路页 · 卡片式」）：能去的在前，条件没到、作者愿意露面的锁着排在后面。
 * 去过的写在底部，错过的不再出现；还没连到的地方不提（卡片式不画问号）。
 */
export function RouteCards({ cmd, onPick, onGallery, onSettings, onMenu, backdropUrl, suspended = false }: RouteScreenProps) {
  const s = useS();
  const t = useStrings();
  const { compact } = useLayout();
  const { go, anyway } = useGoText(t);
  const [hot, setHot] = useState<string | null>(null);
  const [asking, setAsking] = useState<RouteStopView | null>(null);
  const cards = useRef<HTMLDivElement | null>(null);
  const idle = useRef<HTMLDivElement | null>(null);
  useOptionKeys(asking || suspended ? idle : cards);
  useEntrance(cards);
  const cancel = useCallback(() => setAsking(null), []);
  const stops = [...cmd.stops.filter((x) => x.state === "open"), ...cmd.stops.filter((x) => x.state === "locked")];
  const titles = new Map(cmd.stops.flatMap((x) => (x.title ? [[x.chapter, x.title] as const] : [])));
  const from = cmd.walked.find((w) => w.chapter === cmd.from)?.title ?? cmd.walked[cmd.walked.length - 1]?.title;
  const title = cmd.title ?? t.routeTitle;
  const walked = cmd.walked.slice(-WALKED_SHOWN);
  const pick = (stop: RouteStopView) => (stop.closes ? setAsking(stop) : onPick(stop.chapter));
  return (
    <div role="region" aria-label={title} style={{ ...s.layer, ...s.routeLayer }} data-route={cmd.storylineId}>
      {backdropUrl ? <img src={backdropUrl} alt="" aria-hidden="true" draggable={false} style={s.routeBackdrop} /> : <PageBackdrop />}
      <div aria-hidden="true" style={{ ...s.routeShade, ...(backdropUrl ? s.routeShadeDeep : null) }} />
      <header style={s.routeHead}>
        {from ? <p style={s.routeKicker}>{fill(t.routeAfter, { name: from })}</p> : null}
        <h1 style={s.routeTitle} lang={scriptLang(title)}>{title}</h1>
      </header>
      <RouteNav onGallery={onGallery} onSettings={onSettings} onMenu={onMenu} />
      <div ref={cards} role="list" style={s.routeCards}>
        {stops.map((stop) => (
          <StopCard
            key={stop.chapter}
            stop={stop}
            go={go}
            hot={hot === stop.chapter}
            dim={hot !== null && hot !== stop.chapter}
            onHot={(on) => setHot(on && stop.state === "open" ? stop.chapter : null)}
            onPick={() => pick(stop)}
          />
        ))}
      </div>
      {!compact && walked.length ? (
        <footer style={s.routeWalked} data-route-walked="">
          <span style={s.routeWalkedLabel}>{t.routeWalked}</span>
          {cmd.walked.length > walked.length ? <span aria-hidden="true">…</span> : null}
          {walked.map((w, i) => (
            <span key={w.chapter} style={s.routeWalkedItem}>
              {i > 0 ? <span aria-hidden="true" style={s.routeWalkedLine} /> : null}
              <RouteGem />
              <span lang={scriptLang(w.title)}>{w.title}</span>
            </span>
          ))}
        </footer>
      ) : null}
      {asking ? <OneWayDialog stop={asking} titles={titles} anyway={anyway} onCancel={cancel} onGo={() => onPick(asking.chapter)} /> : null}
    </div>
  );
}

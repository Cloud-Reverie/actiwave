"use client";
import { useCallback, useEffect, useRef, useState, type CSSProperties } from "react";
import type { RouteCommand, RouteStopView } from "@actiwave/runtime-core";
import { fill, useStrings, type PlayerStrings } from "../i18n";
import { useIsPreview, useLayout } from "../layout";
import { usePackArt, useS, useSkinInfo } from "../styles-context";
import { scriptLang } from "../styles/tracking";
import { BitmapPlate, PlayerButton } from "./button";
import { useEntrance, useOptionKeys } from "./keys";
import { useChipArt, useControlArt } from "./pack-art";
import { PageBackdrop } from "./page-backdrop";
import { PlayerPanel } from "./panel";
import { ConfirmDialog } from "./settings";
import { RoundSysButton, useRoundArt } from "./title";

/** 选路页的数据（ADR-097）：走完一章，玩家挑下一章 */
export interface RouteScreenProps {
  cmd: RouteCommand;
  onPick: (chapter: string) => void;
  onGallery?: () => void;
  onSettings?: () => void;
  onMenu: () => void;
  /** 能去的各章第一拍的视频与背景：玩家在挑的时候先载好 */
  preload?: ReadonlyArray<{ videoUrl?: string; bgUrl?: string }>;
  /** 页面背景：与剧情回廊同一套画卷背景（这条线自己的，或纹样包全景）；没有时画主题舞台 */
  backdropUrl?: string;
  /** 设置页开着：快捷键不响应 */
  suspended?: boolean;
}

/** 坐船出海的纹样包：去下一处说「启航」，别的说「去这里」 */
const SAILING = new Set(["nautilus", "voyage"]);
function useGoText(t: PlayerStrings): { go: string; anyway: string } {
  const { ornament } = useSkinInfo();
  // 发布包里是冻结键「id@版本」
  return SAILING.has(ornament?.split("@")[0] ?? "") ? { go: t.routeSail, anyway: t.routeSailAnyway } : { go: t.routeGo, anyway: t.routeGoAnyway };
}

/** 走过的一处：纹样包有进度节点用位图，否则画一粒菱形 */
export function RouteGem() {
  const s = useS();
  const lit = usePackArt((p) => p.progress, (p) => ({ lit: p.milestoneLit }))?.[1].lit;
  return lit ? <img src={lit} alt="" aria-hidden="true" draggable={false} style={s.routeGemArt} /> : <span aria-hidden="true" style={s.routeGem} />;
}

function LockIcon() {
  return (
    <svg aria-hidden="true" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" style={{ flex: "none", display: "block" }}>
      <rect x="4" y="11" width="16" height="10" rx="2" />
      <path d="M8 11V7a4 4 0 0 1 8 0v4" />
    </svg>
  );
}

/** 右上：剧情回廊、设置、主菜单。纹样包有圆钮用圆钮（手机上不写字），否则是一排文字按钮 */
function RouteNav({ onGallery, onSettings, onMenu }: Pick<RouteScreenProps, "onGallery" | "onSettings" | "onMenu">) {
  const s = useS();
  const t = useStrings();
  const { compact } = useLayout();
  const round = useRoundArt();
  const gallery = useControlArt()?.gallery;
  const items = [
    ...(onGallery ? [{ key: "gallery", label: t.gallery, icon: gallery, run: onGallery }] : []),
    ...(onSettings ? [{ key: "settings", label: t.settings, icon: round?.settings, run: onSettings }] : []),
    { key: "menu", label: t.mainMenu, icon: round?.quit, run: onMenu },
  ];
  const art = round && items.every((i) => i.icon) ? round : undefined;
  return (
    <nav aria-label={t.mainMenu} style={s.routeNav}>
      {items.map((i) =>
        art ? (
          <RoundSysButton key={i.key} bg={art} icon={i.icon!} label={i.label} iconOnly={compact} onClick={i.run} />
        ) : (
          <button key={i.key} type="button" style={s.routeNavBtn} data-route-nav={i.key} onClick={i.run}>
            {i.label}
          </button>
        ),
      )}
    </nav>
  );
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

/** 不能回头的提醒里点名的一处：纹样包有小铭牌用铭牌底图 */
function PlaceChip({ name, style }: { name: string; style?: CSSProperties }) {
  const { compact } = useLayout();
  const chip = useChipArt();
  if (!chip) return <span style={style} lang={scriptLang(name)}>{name}</span>;
  const [art, urls] = chip;
  const h = compact ? 32 : 36;
  return (
    <span style={{ ...style, position: "relative", height: h, border: 0, background: "none", borderRadius: 0 }} lang={scriptLang(name)}>
      <BitmapPlate geo={{ url: urls.normal, size: art.size, slice: art.slice }} h={h} locked={false} />
      <span style={{ position: "relative" }}>{name}</span>
    </span>
  );
}

/** 去了会错过别处：先说清楚错过哪几处，再让玩家决定 */
function OneWayDialog({ stop, titles, anyway, onCancel, onGo }: { stop: RouteStopView; titles: Map<string, string>; anyway: string; onCancel: () => void; onGo: () => void }) {
  const t = useStrings();
  const names = (stop.closes?.chapters ?? []).flatMap((c) => titles.get(c) ?? []);
  const hidden = stop.closes?.hidden ?? 0;
  return (
    <ConfirmDialog
      title={fill(t.routeWarnTitle, { name: stop.title ?? "" })}
      onCancel={onCancel}
      actions={[
        { key: "stay", label: t.routeThink, run: onCancel },
        { key: "go", label: anyway, run: onGo, primary: true },
      ]}
    >
      {(p) =>
        names.length ? (
          <>
            <p style={p.confirmNote}>{t.routeWarnNote}</p>
            <div style={p.routeCloses} data-route-closes="">
              {names.map((name) => (
                <PlaceChip key={name} name={name} style={p.routePlace} />
              ))}
            </div>
            {hidden ? <p style={p.confirmNote}>{fill(t.routeWarnHidden, { n: hidden })}</p> : null}
          </>
        ) : (
          <p style={p.confirmNote}>{fill(t.routeWarnOnlyHidden, { n: hidden })}</p>
        )
      }
    </ConfirmDialog>
  );
}

/** 挑的时候先把各章第一拍载进浏览器缓存：一条一条来，离开选路页就停 */
function usePreload(list: RouteScreenProps["preload"]) {
  const preview = useIsPreview();
  const key = JSON.stringify(list ?? []);
  useEffect(() => {
    if (preview) return;
    const items = JSON.parse(key) as NonNullable<RouteScreenProps["preload"]>;
    const stop = new AbortController();
    for (const i of items) if (i.bgUrl) new Image().src = i.bgUrl;
    void (async () => {
      for (const i of items) {
        if (!i.videoUrl || stop.signal.aborted) continue;
        // 载不到就算了：进章时照常从网络加载
        await fetch(i.videoUrl, { signal: stop.signal }).then((r) => r.blob()).catch(() => undefined);
      }
    })();
    return () => stop.abort();
  }, [key, preview]);
}

/** 底部只写最近走过的几处，免得一长串把卡片挤走 */
const WALKED_SHOWN = 4;

/**
 * 选路页（ADR-097，设计稿「选路页 · 卡片式」）：能去的在前，条件没到、作者愿意露面的锁着排在后面。
 * 去过的写在底部，错过的不再出现；还没连到的地方不提（卡片式不画问号）。
 */
export function RouteScreen({ cmd, onPick, onGallery, onSettings, onMenu, preload, backdropUrl, suspended = false }: RouteScreenProps) {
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
  usePreload(preload);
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

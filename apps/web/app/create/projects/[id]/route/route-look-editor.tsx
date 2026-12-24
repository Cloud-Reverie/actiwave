"use client";

/**
 * 选路页样式(ADR-097):玩家挑下一章时看到的页面。左边是和游戏里同一套画法的预览,地图上的每一处可以拖,线可以拖弯;
 * 右边选卡片或地图、背景图、标题和几个开关。窄屏时两块都在右边滑出的面板里。
 */
import type { ChapterRoute } from "@actiwave/dsl";
import { getOrnament, type ThemeSpec } from "@actiwave/theme";
import { api } from "@actiwave/api/client";
import { useQuery } from "@tanstack/react-query";
import dynamic from "next/dynamic";
import { useEffect, useMemo, useState } from "react";
import { Island, IslandButton, IslandSep } from "@/components/canvas-island";
import { IslandIcon } from "@/components/icons";
import { SideSheet } from "@/components/side-sheet";
import { Tabs } from "@/components/tabs";
import { MapHandles, type MapPick } from "./map-handles";
import { planLinks, planView, tryStart, tryView, tryWalk } from "./route-look";
import { RouteLookPanel } from "./route-look-panel";
import type { StopCard } from "./route-view";

const RoutePagePreview = dynamic(() => import("@actiwave/runtime-react").then((m) => m.RoutePagePreview), { ssr: false });

export interface RouteLookEditorProps {
  projectId: string;
  storyline: string;
  route: ChapterRoute;
  cards: ReadonlyMap<string, StopCard>;
  pictures: Readonly<Record<string, string>>;
  /** 作品主题;null = 经典播放器 */
  theme: ThemeSpec | null;
  /** 这条线的画卷背景:卡片式的页面铺在最底下 */
  backdropUrl?: string;
  docked: boolean;
  /** 撤销、保存状态:停靠时与预览的按钮排在一起 */
  tools: React.ReactNode;
  onChange: (next: ChapterRoute, key?: string) => void;
  onPicture: (assetId: string, url: string | null) => void;
  onClose: () => void;
}

export function RouteLookEditor(props: RouteLookEditorProps) {
  const { projectId, route, cards, pictures, theme, backdropUrl, docked, tools, onChange, onClose } = props;
  const [device, setDevice] = useState<"desktop" | "phone">("desktop");
  const [picked, setPicked] = useState<MapPick | null>(null);
  /** 正在拖的那一份,松手才写进草稿 */
  const [dragged, setDragged] = useState<ChapterRoute | null>(null);
  /** 试一下:走到哪了;null = 在摆位置 */
  const [walk, setWalk] = useState<{ walked: string[]; choices: number } | null>(null);
  const art = useQuery({ queryKey: ["creator", "projects", projectId, "theme-art", theme?.ornament ?? ""], queryFn: () => api.creatorThemeArt(projectId), staleTime: Infinity });
  const chart = getOrnament(theme?.ornament)?.player?.chart;
  const themeMap = chart && art.data?.assets.files?.[chart.zh];

  const shown = dragged ?? route;
  const mapped = shown.look === "map";
  const mapUrl = shown.map?.picture ? pictures[shown.map.picture.assetId] : themeMap;
  const drawn = mapped && Boolean(mapUrl);
  const cmd = useMemo(() => {
    if (walk) return tryView(shown, cards, pictures, walk.walked);
    return drawn ? planView(shown, cards, pictures) : tryView(shown, cards, pictures, tryStart(shown, cards).walked);
  }, [walk, drawn, shown, cards, pictures]);
  const links = useMemo(() => (drawn && !walk ? planLinks(shown) : undefined), [drawn, walk, shown]);

  // Esc:先放开选中的那一处,再退出试一下,最后收起
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement | null;
      if (e.key !== "Escape" || e.defaultPrevented || el?.closest("input, textarea, [role=dialog]")) return;
      if (picked) setPicked(null);
      else if (walk) setWalk(null);
      else if (docked) onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [picked, walk, docked, onClose]);

  const start = tryStart(route, cards);
  const bar = (
    <>
      <span className="route-look-label">预览</span>
      <Tabs
        size="sm"
        label="预览的屏幕"
        value={device}
        onChange={setDevice}
        items={[
          { value: "desktop", label: "电脑" },
          { value: "phone", label: "手机横屏" },
        ]}
      />
      <IslandSep />
      <IslandButton
        icon={walk ? "undo" : "entry"}
        label={walk ? "回去调整" : "试一下"}
        on={Boolean(walk)}
        disabled={!walk && start.choices === 0}
        title={walk ? undefined : start.choices === 0 ? "接好至少两处能选的地方，才有得试" : "像玩家那样挑一挑下一章"}
        onClick={() => {
          setPicked(null);
          setWalk(walk ? null : start);
        }}
      />
      {docked && (
        <>
          <IslandSep />
          {tools}
        </>
      )}
    </>
  );
  const preview = (
    <div className={`route-look-fit ${device}`}>
      <RoutePagePreview
        className="route-look-frame"
        cmd={cmd}
        links={links}
        device={device}
        live={Boolean(walk)}
        theme={theme}
        skin={art.data}
        backdropUrl={backdropUrl}
        onPick={(chapter) => setWalk((w) => w && tryWalk(route, cards, [...w.walked, chapter]))}
      >
        {drawn && !walk ? (plane) => <MapHandles plane={plane} route={shown} cards={cards} picked={picked} onPick={setPicked} onDrag={setDragged} onChange={onChange} /> : undefined}
      </RoutePagePreview>
      {walk?.choices === 0 && (
        <div className="route-look-end">
          <p>走到头了，后面没有要挑的地方。</p>
          <button type="button" className="graph-btn primary" onClick={() => setWalk(start)}>
            从头再试
          </button>
        </div>
      )}
    </div>
  );
  const note = (
    <p className="route-look-note">
      <IslandIcon name="info" size={16} />
      {walk ? "有开启条件的地方先锁着给你看，去了会错过别处的会先提醒。" : theme?.name ? `框线、按钮、字体跟着播放器主题走，现在是「${theme.name}」。` : "框线、按钮、字体跟着播放器主题走，现在是经典样式。"}
    </p>
  );
  const panel = <RouteLookPanel {...props} themeMap={themeMap} mapUrl={mapUrl} picked={picked} onPick={setPicked} />;

  if (!docked)
    return (
      <SideSheet open title="选路页样式" guardChanges={false} width={560} onClose={onClose}>
        <div className="route-look-sheet">
          <div className="route-look-bar">{bar}</div>
          {preview}
          {note}
          {panel}
        </div>
      </SideSheet>
    );
  return (
    <>
      <div className="route-look-view">
        <Island className="route-look-bar" role="toolbar" aria-label="预览">
          {bar}
        </Island>
        <div className="route-look-room">{preview}</div>
        <Island className="route-look-foot">{note}</Island>
      </div>
      <aside className="route-panel" aria-label="选路页样式">
        <header>
          <div>
            <h3>选路页样式</h3>
            <small>玩家选下一章时看到的页面</small>
          </div>
          <button type="button" className="route-icon-btn framed" aria-label="收起样式" onClick={onClose}>
            <IslandIcon name="close" size={16} />
          </button>
        </header>
        {panel}
        <footer>
          <button type="button" className="graph-btn primary" onClick={onClose}>
            完成
          </button>
        </footer>
      </aside>
    </>
  );
}

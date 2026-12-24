"use client";

/** 「选路页样式」右边的设置(ADR-097):卡片或地图、标题、背景图、哪几处放在图上、三个开关 */
import { useState } from "react";
import { IslandIcon } from "@/components/icons";
import { AssetPickerOverlay } from "../codex/asset-picker";
import type { MapPick } from "./map-handles";
import { MapMaker } from "./map-maker";
import type { RouteLookEditorProps } from "./route-look-editor";
import { freeMapSpot, patchMap, withLook, withSpot } from "./route-look";

type Text = "title" | "here" | "aside";

export function RouteLookPanel({ projectId, storyline, route, cards, themeMap, mapUrl, picked, onPick, onChange, onPicture }: Pick<RouteLookEditorProps, "projectId" | "storyline" | "route" | "cards" | "onChange" | "onPicture"> & {
  /** 主题自带的地图 */
  themeMap?: string;
  /** 现在用的那张;没有 = 玩家看到的还是卡片 */
  mapUrl?: string;
  picked: MapPick | null;
  onPick: (next: MapPick | null) => void;
}) {
  const [picking, setPicking] = useState(false);
  const [making, setMaking] = useState(false);
  const mapped = route.look === "map";
  const map = route.map ?? {};
  const title = (c: string) => cards.get(c)?.title ?? "";
  const placed = route.stops.filter((s) => s.spot);
  const aside = route.stops.filter((s) => !s.spot);
  const chosen = picked && "stop" in picked ? picked.stop : null;

  const field = (key: Text, label: string, placeholder: string, max: number, hint?: string) => (
    <label className="route-field">
      {label}
      <input
        maxLength={max}
        value={(key === "title" ? route.title : map[key]) ?? ""}
        placeholder={placeholder}
        onChange={(e) => {
          const text = e.target.value || undefined;
          if (key !== "title") return onChange(patchMap(route, { [key]: text }), key);
          const { title: _old, ...rest } = route;
          onChange(text ? { ...rest, title: text } : rest, "title");
        }}
      />
      {hint && <span className="route-hint">{hint}</span>}
    </label>
  );
  /** 缺省都是开着:开着时不写进数据 */
  const flip = (key: "trail" | "ahead" | "warn", label: string) => {
    const on = (key === "warn" ? route.warn : map[key]) !== false;
    const set = () => {
      if (key !== "warn") return onChange(patchMap(route, { [key]: on ? false : undefined }));
      const { warn: _old, ...rest } = route;
      onChange(on ? { ...rest, warn: false } : rest);
    };
    return (
      <div className="route-switch">
        <span>{label}</span>
        <button type="button" role="switch" aria-checked={on} aria-label={label} className="ai-switch" onClick={set}>
          <span />
        </button>
      </div>
    );
  };
  return (
    <div className="route-panel-body route-look-form">
      <div className="route-look-kinds" role="group" aria-label="选路页的样子">
        {(
          [
            ["cards", "卡片", "cards"],
            ["map", "地图", "pin"],
          ] as const
        ).map(([look, label, icon]) => (
          <button key={look} type="button" aria-pressed={(route.look ?? "cards") === look} onClick={() => (route.look ?? "cards") !== look && onChange(withLook(route, look))}>
            <IslandIcon name={icon} size={18} />
            {label}
          </button>
        ))}
      </div>
      {field("title", "标题", "接下来去哪", 40)}
      {mapped && (
        <>
          <section className="route-block" aria-label="背景图">
            <h4>背景图</h4>
            <div className="route-map-art">
              <span>{mapUrl ? <img src={mapUrl} alt="现在用的地图" /> : <IslandIcon name="image" size={20} />}</span>
              <button type="button" className="graph-btn" onClick={() => setPicking(true)}>
                {mapUrl ? "换一张" : "选一张"}
              </button>
              <button type="button" className="graph-btn" aria-expanded={making} onClick={() => setMaking((v) => !v)}>
                <IslandIcon name="spark" size={16} /> AI 画一张
              </button>
            </div>
            {map.picture && (
              <button type="button" className="route-more" onClick={() => onChange(patchMap(route, { picture: undefined }))}>
                {themeMap ? "换回主题自带的地图" : "不用这张"}
              </button>
            )}
            {!mapUrl && <p className="route-hint warn">{map.picture ? "这张图用不了了，换一张吧。" : "这套主题没有自带地图。选好一张图之前，玩家看到的还是卡片。"}</p>}
            {making && <MapMaker projectId={projectId} storyline={storyline} onUse={onPicture} onClose={() => setMaking(false)} />}
          </section>

          <section className="route-block" aria-label="放在图上的地方">
            <h4>放在图上的地方</h4>
            {placed.length > 0 ? (
              <div className="route-chips">
                {placed.map((s) => (
                  <button key={s.chapter} type="button" className={`route-chip pick${chosen === s.chapter ? " on" : ""}`} aria-pressed={chosen === s.chapter} onClick={() => onPick(chosen === s.chapter ? null : { stop: s.chapter })}>
                    {title(s.chapter)}
                  </button>
                ))}
              </div>
            ) : (
              <p className="route-hint">还没有放上去的地方。</p>
            )}
            {chosen && placed.some((s) => s.chapter === chosen) && (
              <button
                type="button"
                className="route-more"
                onClick={() => {
                  onChange(withSpot(route, chosen, undefined));
                  onPick(null);
                }}
              >
                把「{title(chosen)}」收到角落
              </button>
            )}
          </section>

          {aside.length > 0 && (
            <section className="route-block" aria-label="不放在图上，收在角落">
              <h4>不放在图上，收在角落</h4>
              {aside.map((s) => {
                const url = cards.get(s.chapter)?.pictureUrl;
                return (
                  <div key={s.chapter} className="route-aside-row">
                    <span>{url ? <img src={url} alt="" /> : <IslandIcon name="image" size={18} />}</span>
                    <strong>{title(s.chapter)}</strong>
                    <button
                      type="button"
                      className="graph-btn"
                      onClick={() => {
                        onChange(withSpot(route, s.chapter, freeMapSpot(route)));
                        onPick({ stop: s.chapter });
                      }}
                    >
                      放到图上
                    </button>
                  </div>
                );
              })}
              {field("aside", "角落上面写", "别处", 20)}
            </section>
          )}
          {field("here", "玩家在的地方写", "你在这里", 20)}
        </>
      )}
      <div className="route-switches">
        {mapped && flip("trail", "画出走过的路线")}
        {mapped && flip("ahead", "还没连到的地方显示成问号")}
        {flip("warn", "要错过别处时，先提醒玩家")}
      </div>
      {picking && (
        <AssetPickerOverlay
          projectId={projectId}
          title="挑一张地图"
          hint="横的，16:9 最合适；名字由播放器写在图上，图里不用有字。也可以把图片直接拖进来上传。"
          onClose={() => setPicking(false)}
          onPick={(file) => {
            setPicking(false);
            onPicture(file.assetId, file.url);
          }}
        />
      )}
    </div>
  );
}

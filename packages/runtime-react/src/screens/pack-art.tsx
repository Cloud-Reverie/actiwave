"use client";
import { useState, type ButtonHTMLAttributes, type CSSProperties, type ReactNode } from "react";
import { useLayout } from "../layout";
import { usePackArt } from "../styles-context";
import { BitmapPlate } from "./button";
import { CloseIcon } from "./stage";

/**
 * 纹样包的小件位图（ADR-072 补充，第三批）：控制条图标、关闭叉、设置页小铭牌与音量滑块、图鉴书签。
 * 每组素材缺一张就整组不用，退回原来的矢量或平台样式。
 */

/** 控制条图标（设置图标借用圆钮那组的齿轮） */
export function useControlArt() {
  const icons = usePackArt((p) => p.controlIcons, (i) => i)?.[1];
  const gear = usePackArt((p) => p.roundButton, (r) => ({ settings: r.icons.settings }))?.[1];
  return icons ? { ...icons, settings: gear?.settings } : undefined;
}

export function PackIcon({ src, size }: { src: string; size: number }) {
  return <img src={src} alt="" aria-hidden="true" draggable={false} width={size} height={size} style={{ display: "block", margin: "auto", width: size, height: size }} />;
}

/** 关闭叉：有纹样包位图用位图，否则矢量 */
export function CloseGlyph() {
  const art = useControlArt();
  const { compact } = useLayout();
  return art ? <PackIcon src={art.close} size={compact ? 18 : 20} /> : <CloseIcon />;
}

/** 小铭牌（player.chip）：设置页的开关与语言选项。没有素材时返回 undefined，调用方用原样式 */
export function useChipArt() {
  return usePackArt((p) => p.chip, (c) => ({ normal: c.normal, active: c.active }));
}

type ChipArt = NonNullable<ReturnType<typeof useChipArt>>;

export function ChipButton({ chip, on, style, children, ...rest }: Omit<ButtonHTMLAttributes<HTMLButtonElement>, "style"> & { chip: ChipArt; on: boolean; style: CSSProperties; children: ReactNode }) {
  const { compact } = useLayout();
  const [art, urls] = chip;
  const h = compact ? 38 : 44;
  const [hover, setHover] = useState(false);
  return (
    <button
      type="button"
      {...rest}
      onMouseEnter={() => setHover(true)}
      onMouseLeave={() => setHover(false)}
      style={{ ...style, position: "relative", height: h, minWidth: Math.round((art.size[0] * h) / art.size[1]), filter: hover && !on ? "brightness(1.18)" : undefined }}
    >
      <BitmapPlate geo={{ url: on ? urls.active : urls.normal, size: art.size, slice: art.slice }} h={h} locked={false} />
      <span style={{ position: "relative" }}>{children}</span>
    </button>
  );
}

/** 图鉴书签（player.tab）：位图宽度是最小宽度，字放在挂带中段 */
export function useTabArt() {
  return usePackArt((p) => p.tab, (c) => ({ normal: c.normal, active: c.active }));
}

type TabArt = NonNullable<ReturnType<typeof useTabArt>>;

export function TabButton({ tab, on, style, children, ...rest }: Omit<ButtonHTMLAttributes<HTMLButtonElement>, "style"> & { tab: TabArt; on: boolean; style: CSSProperties; children: ReactNode }) {
  const { compact } = useLayout();
  const [art, urls] = tab;
  const h = compact ? 44 : 56;
  return (
    <button
      type="button"
      {...rest}
      style={{ ...style, position: "relative", height: h, minWidth: Math.round((art.size[0] * h) / art.size[1]), paddingTop: Math.round(h * 0.12), paddingBottom: Math.round(h * 0.22) }}
    >
      <BitmapPlate geo={{ url: on ? urls.active : urls.normal, size: art.size, slice: art.slice }} h={h} locked={false} edge="stretch" />
      <span style={{ position: "relative", display: "inline-flex", alignItems: "center", gap: 4 }}>{children}</span>
    </button>
  );
}

/** 音量滑块（player.slider + player.progress 的轨道与填充）。没有素材时返回 undefined */
export function useSliderArt() {
  return usePackArt(
    (p) => (p.slider && p.progress ? { knob: p.slider, bar: p.progress } : undefined),
    (a) => ({ knob: a.knob.knob, knobActive: a.knob.knobActive, track: a.bar.track, fill: a.bar.fill }),
  );
}

type SliderArt = NonNullable<ReturnType<typeof useSliderArt>>;

/**
 * 位图滑块：画轨道、填充与圆钮，上面盖一层透明的原生 range（键盘、读屏、拖动都交给它）。
 * 原生滑块左右各缩进 cap − 8，使它的拇指行程与画出来的填充区对齐。
 */
export function BitmapRange({ art: [art, urls], value, onChange, label, valueText }: { art: SliderArt; value: number; onChange: (v: number) => void; label?: string; valueText: string }) {
  const { compact } = useLayout();
  const [active, setActive] = useState(false);
  const h = compact ? 12 : 14;
  const k = h / art.bar.trackSize[1];
  const cap = Math.round(art.bar.cap * k * 10) / 10;
  const fillH = Math.max(2, Math.round(art.bar.fillHeight * k));
  const knob = compact ? 24 : 28;
  const box = Math.max(32, knob);
  const frac = Math.max(0, Math.min(100, value)) / 100;
  return (
    <span style={{ position: "relative", flex: 1, height: box, minWidth: 0 }}>
      <span
        aria-hidden="true"
        style={{ position: "absolute", left: 0, right: 0, top: (box - h) / 2, height: h, boxSizing: "border-box", borderStyle: "solid", borderColor: "transparent", borderWidth: `0 ${cap}px`, borderImage: `url("${urls.track}") 0 ${art.bar.cap} 0 ${art.bar.cap} fill / 0 ${cap}px stretch` }}
      />
      <span
        aria-hidden="true"
        style={{ position: "absolute", left: cap, top: (box - fillH) / 2, height: fillH, width: `calc((100% - ${cap * 2}px) * ${frac})`, backgroundImage: `url("${urls.fill}")`, backgroundRepeat: "repeat-x", backgroundSize: `auto ${fillH}px` }}
      />
      <img
        src={active ? urls.knobActive : urls.knob}
        alt=""
        aria-hidden="true"
        draggable={false}
        style={{ position: "absolute", top: (box - knob) / 2, width: knob, height: knob, left: `calc(${cap}px + (100% - ${cap * 2}px) * ${frac} - ${knob / 2}px)`, pointerEvents: "none", filter: active ? "drop-shadow(0 0 6px rgba(120, 220, 210, .55))" : undefined }}
      />
      <input
        type="range"
        min={0}
        max={100}
        step={10}
        value={value}
        aria-label={label}
        aria-valuetext={valueText}
        onChange={(e) => onChange(Number(e.target.value))}
        onFocus={() => setActive(true)}
        onBlur={() => setActive(false)}
        onMouseEnter={() => setActive(true)}
        onMouseLeave={(e) => {
          if (document.activeElement !== e.currentTarget) setActive(false);
        }}
        style={{ position: "absolute", top: 0, bottom: 0, left: cap - 8, width: `calc(100% - ${(cap - 8) * 2}px)`, height: "100%", margin: 0, opacity: 0, cursor: "pointer" }}
      />
    </span>
  );
}

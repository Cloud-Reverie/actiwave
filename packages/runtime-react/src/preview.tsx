"use client";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import type { PlayBundle } from "@actiwave/runtime-core";
import { LocaleContext, stringsFor, type PlayerLocale } from "./i18n";
import { LayoutContext } from "./layout";
import { PlayerKitContext, useResolvedKit } from "./screens/registry";
import { TitleScreen } from "./screens/title";
import { SkinContext, StylesContext, usePlayerSkinInfo, usePlayerStyles } from "./styles-context";
import { SYSTEM_STYLES, type Styles } from "./styles";

// ---------- 标题画面预览(发布页「玩家看到的标题画面」) ----------

export interface PlayerTitlePreviewProps {
  meta: PlayBundle["meta"];
  /** 作品主题;null/缺省 = 经典播放器 */
  theme?: PlayBundle["theme"] | null;
  locale?: PlayerLocale;
  branding?: ReactNode;
  className?: string;
}

/** 预览按 1280×720 渲染后等比缩放到容器宽度,与玩家在桌面上看到的一致;不可交互 */
const PREVIEW_W = 1280;
const PREVIEW_H = 720;

export function PlayerTitlePreview({ meta, theme, locale, branding, className }: PlayerTitlePreviewProps) {
  const t = useMemo(() => stringsFor(locale), [locale]);
  const base = usePlayerStyles(theme ?? undefined, false);
  const kit = useResolvedKit(theme);
  const skinInfo = usePlayerSkinInfo(theme ?? undefined);
  // vw 按真实视口计算，预览画布是固定 1280 宽，换成等价像素
  const s = useMemo<Styles>(() => ({ ...base, titlePanel: { ...base.titlePanel, maxWidth: PREVIEW_W * 0.8 } }), [base]);
  const box = useRef<HTMLDivElement | null>(null);
  const [scale, setScale] = useState(0.4);
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const update = () => setScale(el.clientWidth / PREVIEW_W || 0.4);
    update();
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const layout = useMemo(() => ({ compact: false, portraitPhone: false }), []);
  return (
    <div ref={box} className={className} style={{ position: "relative", aspectRatio: `${PREVIEW_W} / ${PREVIEW_H}`, overflow: "hidden" }} aria-hidden>
      <LocaleContext.Provider value={t}>
        <LayoutContext.Provider value={layout}>
          <StylesContext.Provider value={s}>
            <PlayerKitContext.Provider value={kit}>
    <SkinContext.Provider value={skinInfo}>
            <div
              inert
              style={{ ...s.root, position: "absolute", inset: "auto", left: 0, top: 0, width: PREVIEW_W, height: PREVIEW_H, transform: `scale(${scale})`, transformOrigin: "0 0", zIndex: 0, pointerEvents: "none" }}
            >
              <TitleScreen meta={meta} hasSave={false} onStart={noop} onLoad={noop} onExit={noop} />
              {branding ? (
                <div style={SYSTEM_STYLES.branding}>
                  <div style={theme?.mode === "light" ? SYSTEM_STYLES.brandingPlate : undefined}>{branding}</div>
                </div>
              ) : null}
            </div>
            </SkinContext.Provider>
    </PlayerKitContext.Provider>
          </StylesContext.Provider>
        </LayoutContext.Provider>
      </LocaleContext.Provider>
    </div>
  );
}

const noop = () => undefined;

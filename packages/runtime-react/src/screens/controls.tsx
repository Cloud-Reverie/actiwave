"use client";
import type { ReactNode } from "react";
import { useStrings } from "../i18n";
import { useS } from "../styles-context";
import { NewBadge } from "./badge";
import { PlayerPlate } from "./button";
import { useScreenLayout, type LayoutRegistry } from "./registry";
import { CloseGlyph, PackIcon, useControlArt } from "./pack-art";
import { CodexIcon, GalleryIcon, SettingsIcon, SoundIcon } from "./stage";

/**
 * 游戏内控件（ADR-067 player.controls）：自动播放、静音、回廊、图鉴、设置、结束。
 * 各版式读同一份数据；没给回调的控件不出现。位置不归这里管，由舞台的容器摆放。
 */
export interface ControlsProps {
  autoPlay: boolean;
  onToggleAuto: () => void;
  muted: boolean;
  onToggleMute: () => void;
  onGallery?: () => void;
  onCodex?: () => void;
  /** 图鉴有没看过的新条目 */
  codexNew?: boolean;
  onSettings?: () => void;
  onExit?: () => void;
}

interface Item {
  key: string;
  label: string;
  icon: ReactNode;
  onClick: () => void;
  pressed?: boolean;
  badge?: boolean;
}

/** 图标类控件（自动播放是文字开关，各版式自己画） */
function useItems({ muted, onToggleMute, onGallery, onCodex, codexNew, onSettings }: ControlsProps): Item[] {
  const t = useStrings();
  // 纹样包有控制条图标时用位图（ADR-072 补充）
  const art = useControlArt();
  const icon = (src: string | undefined, vector: ReactNode) => (src ? <PackIcon src={src} size={22} /> : vector);
  const items: Item[] = [{ key: "mute", label: t.mute, icon: icon(art && (muted ? art.soundOff : art.sound), <SoundIcon muted={muted} />), onClick: onToggleMute, pressed: muted }];
  if (onGallery) items.push({ key: "gallery", label: t.galleryOpen, icon: icon(art?.gallery, <GalleryIcon />), onClick: onGallery });
  if (onCodex) items.push({ key: "codex", label: t.codexOpen, icon: icon(art?.codex, <CodexIcon />), onClick: onCodex, badge: codexNew });
  if (onSettings) items.push({ key: "settings", label: t.settings, icon: icon(art?.settings, <SettingsIcon />), onClick: onSettings });
  return items;
}

/** buttons（现状）：一个个分开的圆角按钮 */
function ButtonsControls(props: ControlsProps) {
  const s = useS();
  const t = useStrings();
  const { autoPlay, onToggleAuto, onExit } = props;
  const items = useItems(props);
  return (
    <span data-controls="buttons">
      {/* 文字开关而非 ⏭/⏵ 图标:⏭ 惯常表示「跳过」,玩家会误按(创作者体验报告第六节) */}
      <button
        type="button"
        style={{ ...s.iconBtn, ...s.textBtn, ...(autoPlay ? s.iconBtnActive : {}) }}
        title={autoPlay ? t.autoOn : t.autoOff}
        aria-label={autoPlay ? t.autoOn : t.autoOff}
        aria-pressed={autoPlay}
        onClick={onToggleAuto}
      >
        {t.autoShort}
      </button>
      {items.map((it) => (
        <button key={it.key} type="button" style={{ ...s.iconBtn, position: "relative" }} title={it.label} aria-label={it.label} aria-pressed={it.pressed} onClick={it.onClick}>
          {it.icon}
          {it.badge ? (
            <span style={{ position: "absolute", top: 2, right: 2, display: "flex" }}>
              <NewBadge size={10} />
            </span>
          ) : null}
        </button>
      ))}
      {onExit ? (
        <button type="button" style={s.iconBtn} title={t.exit} aria-label={t.exit} onClick={onExit}>
          <CloseGlyph />
        </button>
      ) : null}
    </span>
  );
}

/**
 * strip：连成一条。外形是主题的按钮名牌（rounded 时是一条圆角底板），纹样包的名牌端饰自动带上；
 * 里面的控件不再各画底板，开着的自动播放亮一个强调色的点。
 */
function StripControls(props: ControlsProps) {
  const s = useS();
  const t = useStrings();
  const { autoPlay, onToggleAuto, onExit } = props;
  const items = useItems(props);
  return (
    <PlayerPlate data-controls="strip" roundedStyle={s.ctlStripRounded!} shapedStyle={s.ctlStripShaped!}>
      <button type="button" style={s.ctlText} title={autoPlay ? t.autoOn : t.autoOff} aria-label={autoPlay ? t.autoOn : t.autoOff} aria-pressed={autoPlay} onClick={onToggleAuto}>
        <span aria-hidden="true" style={autoPlay ? s.ctlDotOn : s.ctlDot} />
        {t.autoShort}
      </button>
      <span aria-hidden="true" style={s.ctlRule} />
      {items.map((it) => (
        <button key={it.key} type="button" style={s.ctlFlat} title={it.label} aria-label={it.label} aria-pressed={it.pressed} onClick={it.onClick}>
          {it.icon}
          {it.badge ? (
            <span style={{ position: "absolute", top: 4, right: 2, display: "flex" }}>
              <NewBadge size={10} />
            </span>
          ) : null}
        </button>
      ))}
      {onExit ? (
        <>
          <span aria-hidden="true" style={s.ctlRule} />
          <button type="button" style={s.ctlFlat} title={t.exit} aria-label={t.exit} onClick={onExit}>
            <CloseGlyph />
          </button>
        </>
      ) : null}
    </PlayerPlate>
  );
}

export const CONTROLS_LAYOUTS: LayoutRegistry<ControlsProps> = { buttons: ButtonsControls, strip: StripControls };

export function Controls(props: ControlsProps) {
  const Layout = useScreenLayout("controls", CONTROLS_LAYOUTS);
  return <Layout {...props} />;
}

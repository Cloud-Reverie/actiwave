"use client";
import { useEffect, useRef, type CSSProperties, type FocusEvent, type PointerEvent, type ReactNode, type RefObject } from "react";
import { useStrings } from "../i18n";
import { useS, useSkinInfo } from "../styles-context";
import { NewBadge } from "./badge";
import { PlayerPlate } from "./button";
import { usePlayerKit, useScreenLayout, type LayoutRegistry } from "./registry";
import { CloseGlyph, PackIcon, useControlArt } from "./pack-art";
import { CodexIcon, ControlsToggleIcon, GalleryIcon, SettingsIcon, SoundIcon } from "./stage";

/**
 * 游戏内控件（ADR-067 player.controls）：自动播放、静音、回廊、图鉴、设置、结束。
 * 各版式读同一份数据；没给回调的控件不出现。位置不归这里管，由舞台的容器摆放。
 *
 * 平时只留一个开关钮，点开才展开整组（ADR-100）。收放的规则都在 Controls 里，对所有版式一样；
 * 版式只管画：收起时只画开关钮，展开时开关钮仍在最右、位置不变，用的还是这个版式自己的底板。
 */
export interface ControlsProps {
  /** 展开着没有；状态放在游戏画面里，点画面时要先收起而不是推进 */
  open: boolean;
  onOpenChange: (open: boolean) => void;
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

/** 展开后这么久没有操作就自己收起 */
export const CONTROLS_IDLE_MS = 5000;

/** 版式拿到的数据：在 ControlsProps 之上多一个开关钮的引用（收起时焦点回到它） */
interface LayoutProps extends ControlsProps {
  toggleRef: RefObject<HTMLButtonElement | null>;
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

/** 开关钮：收起时图鉴有新内容就把角标挂在它上面，不然收起来就看不到了。hit 是收起时往外扩的点按范围（底板比按钮大时，点底板边上也算） */
function ToggleButton({ open, onOpenChange, onCodex, codexNew, toggleRef, style, badgeAt, hit }: LayoutProps & { style: CSSProperties; badgeAt: CSSProperties; hit?: string }) {
  const t = useStrings();
  const label = open ? t.controlsClose : t.controlsOpen;
  // 纹样包给了位图图标时，这个线性图标跟着用强调色（描边金属的颜色），不在一排位图里显得突兀
  const { tokens } = useSkinInfo();
  const art = useControlArt();
  return (
    <button ref={toggleRef} type="button" data-controls-toggle="" style={{ ...style, position: "relative" }} title={label} aria-label={label} aria-expanded={open} onClick={() => onOpenChange(!open)}>
      {!open && hit ? <span aria-hidden="true" style={{ position: "absolute", inset: hit }} /> : null}
      <span style={art ? { color: tokens.hl } : undefined}>
        <ControlsToggleIcon open={open} />
      </span>
      {!open && onCodex && codexNew ? (
        <span style={{ position: "absolute", display: "flex", ...badgeAt }}>
          <NewBadge size={10} />
        </span>
      ) : null}
    </button>
  );
}

/** buttons（现状）：一个个分开的圆角按钮 */
function ButtonsControls(props: LayoutProps) {
  const s = useS();
  const t = useStrings();
  const { open, autoPlay, onToggleAuto, onExit } = props;
  const items = useItems(props);
  return (
    <span data-controls="buttons">
      {open ? (
        <>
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
        </>
      ) : null}
      <ToggleButton {...props} style={s.iconBtn!} badgeAt={{ top: 2, right: 2 }} />
    </span>
  );
}

/**
 * strip：连成一条。外形是主题的按钮名牌（rounded 时是一条圆角底板），纹样包的名牌端饰自动带上；
 * 里面的控件不再各画底板，开着的自动播放亮一个强调色的点。收起时是同一块底板缩短到只放开关钮（ADR-100）。
 */
function StripControls(props: LayoutProps) {
  const s = useS();
  const t = useStrings();
  const { open, autoPlay, onToggleAuto, onExit } = props;
  const rounded = usePlayerKit().button === "rounded";
  const items = useItems(props);
  return (
    <PlayerPlate data-controls="strip" roundedStyle={s.ctlStripRounded!} shapedStyle={s.ctlStripShaped!}>
      {open ? (
        <>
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
          <span aria-hidden="true" style={s.ctlRule} />
        </>
      ) : null}
      <ToggleButton {...props} style={s.ctlFlat!} badgeAt={{ top: 4, right: 2 }} hit={rounded ? "-2px -6px" : "-2px -20px"} />
    </PlayerPlate>
  );
}

export const CONTROLS_LAYOUTS: LayoutRegistry<LayoutProps> = { buttons: ButtonsControls, strip: StripControls };

/**
 * 收放规则（ADR-100），与版式、主题无关：
 * - 自动播放、静音是开关，点了不收，方便连着调；回廊、图鉴、设置、结束会离开画面，点了就收。
 * - 展开后 CONTROLS_IDLE_MS 没有操作自己收起；鼠标停在上面、键盘焦点在里面时不收。
 * - 点画面收起由游戏画面处理（那一下不推进剧情）。
 */
export function Controls(props: ControlsProps) {
  const Layout = useScreenLayout("controls", CONTROLS_LAYOUTS);
  const { open, onOpenChange, onGallery, onCodex, onSettings, onExit } = props;
  const toggleRef = useRef<HTMLButtonElement | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const held = useRef({ hover: false, focus: false });
  const collapse = useRef(() => undefined as void);
  collapse.current = () => {
    // 鼠标或触屏点过的开关钮还留着焦点：放掉它，免得接着按空格（暂停）变成又把操作栏展开
    toggleRef.current?.blur();
    onOpenChange(false);
  };

  const rearm = () => {
    clearTimeout(timer.current);
    if (open && !held.current.hover && !held.current.focus) timer.current = setTimeout(() => collapse.current(), CONTROLS_IDLE_MS);
  };
  useEffect(() => {
    // 收起时被点的控件已经不在了，它的 leave / blur 不一定会来：清掉，下次展开重新判断
    if (!open) held.current = { hover: false, focus: false };
    rearm();
    return () => clearTimeout(timer.current);
  }, [open]); // eslint-disable-line react-hooks/exhaustive-deps -- 展开、收起时重新计时，其余由下面的事件触发

  // 触屏点一下也会触发 pointerenter，且之后不一定有 leave：只认鼠标的悬停
  const hover = (on: boolean) => (e: PointerEvent) => {
    if (e.pointerType !== "mouse") return;
    held.current.hover = on;
    rearm();
  };
  // 点击也会让按钮拿到焦点，那不算「正在用键盘操作」
  const focus = (e: FocusEvent<HTMLElement>) => {
    held.current.focus = e.type === "focus" && e.target.matches(":focus-visible");
    rearm();
  };
  const press = (e: PointerEvent) => {
    held.current = { hover: e.pointerType === "mouse", focus: false };
    rearm();
  };
  const key = () => {
    held.current.focus = true;
    rearm();
  };
  /** 先把焦点交回开关钮再收起：被点的按钮马上就不在了，键盘用户的焦点不能跟着丢 */
  const leave = (fn?: () => void) =>
    fn &&
    (() => {
      toggleRef.current?.focus();
      onOpenChange(false);
      fn();
    });

  return (
    <span onPointerEnter={hover(true)} onPointerLeave={hover(false)} onPointerDown={press} onKeyDown={key} onFocus={focus} onBlur={focus}>
      <Layout {...props} toggleRef={toggleRef} onGallery={leave(onGallery)} onCodex={leave(onCodex)} onSettings={leave(onSettings)} onExit={leave(onExit)} />
    </span>
  );
}

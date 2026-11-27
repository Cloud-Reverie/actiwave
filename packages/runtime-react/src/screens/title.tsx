"use client";
import type { PlayBundle } from "@actiwave/runtime-core";
import { useStrings } from "../i18n";
import { useS } from "../styles-context";
import { useScreenLayout, type LayoutRegistry } from "./registry";

/** 标题画面的数据（所有版式共用） */
export interface TitleScreenProps {
  meta: PlayBundle["meta"];
  hasSave: boolean;
  onStart: () => void;
  onLoad: () => void;
  onGallery?: () => void;
  onExit?: () => void;
}

/** classic：封面 + 半透明面板 + 竖排菜单 */
function ClassicTitle({ meta, hasSave, onStart, onLoad, onGallery, onExit }: TitleScreenProps) {
  const s = useS();
  const t = useStrings();
  return (
    <div style={{ ...s.layer, ...s.titleLayer }}>
      {meta.coverUrl ? (
        <img src={meta.coverUrl} alt={meta.title} style={s.cover} />
      ) : (
        <div style={s.coverFallback} />
      )}
      <div style={s.titlePanel}>
        <h1 style={s.gameTitle}>{meta.title}</h1>
        {meta.synopsis ? <p style={s.synopsis}>{meta.synopsis}</p> : null}
        <div style={s.menu}>
          <button type="button" style={{ ...s.menuBtn, ...s.primaryBtn }} onClick={onStart}>
            {t.start}
          </button>
          {hasSave ? (
            <button type="button" style={s.menuBtn} onClick={onLoad}>
              {t.load}
            </button>
          ) : null}
          {onGallery ? (
            <button type="button" style={s.menuBtn} onClick={onGallery}>
              {t.gallery}
            </button>
          ) : null}
          {onExit ? (
            <button type="button" style={s.menuBtn} onClick={onExit}>
              {t.exit}
            </button>
          ) : null}
        </div>
      </div>
    </div>
  );
}

export const TITLE_LAYOUTS: LayoutRegistry<TitleScreenProps> = { classic: ClassicTitle };

export function TitleScreen(props: TitleScreenProps) {
  const Layout = useScreenLayout("title", TITLE_LAYOUTS);
  return <Layout {...props} />;
}

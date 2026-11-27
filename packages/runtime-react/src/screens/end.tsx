"use client";
import type { EngineCommand } from "@actiwave/runtime-core";
import { useStrings } from "../i18n";
import { useS } from "../styles-context";
import { useScreenLayout, type LayoutRegistry } from "./registry";

/** 结局画面的数据（所有版式共用） */
export interface EndScreenProps {
  cmd: Extract<EngineCommand, { type: "END" }>;
  onRestart: () => void;
  onGallery?: () => void;
  onExit?: () => void;
}

/** classic（现状）：居中的结局标签、标题与竖排菜单 */
function ClassicEnd({ cmd, onRestart, onGallery, onExit }: EndScreenProps) {
  const s = useS();
  const t = useStrings();
  return (
    <div style={{ ...s.layer, ...s.endLayer }}>
      <p style={s.endLabel}>{t.endingLabel}</p>
      <h1 style={s.endTitle}>{cmd.title ?? t.endingFallback}</h1>
      <div style={s.menu}>
        <button type="button" style={{ ...s.menuBtn, ...s.primaryBtn }} onClick={onRestart}>
          {t.restart}
        </button>
        {onGallery ? (
          <button type="button" style={s.menuBtn} onClick={onGallery}>
            {t.gallery}
          </button>
        ) : null}
        {onExit ? (
          <button type="button" style={s.menuBtn} onClick={onExit}>
            {t.back}
          </button>
        ) : null}
      </div>
    </div>
  );
}

export const END_LAYOUTS: LayoutRegistry<EndScreenProps> = { classic: ClassicEnd };

export function EndScreen(props: EndScreenProps) {
  const Layout = useScreenLayout("ending", END_LAYOUTS);
  return <Layout {...props} />;
}

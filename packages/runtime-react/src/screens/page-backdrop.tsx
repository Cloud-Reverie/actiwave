"use client";
import { getOrnament } from "@actiwave/theme";
import { BackdropTexture, ScrollThemeScope, StageLayers } from "../scroll";
import { useSkinInfo } from "../styles-context";

/**
 * 没有成片衬底的全屏页（选角、身份、章节结算、结局页）的主题背景（ADR-068）：底纹（主题纹理）加纹样包的
 * 远景、光、暗角、边饰、四角与浮动。纹样包没有 stage 时不画，这些页面照旧只有底色。
 * 垫在页面内容下面（z-index -1），所在的页面层要建立层叠上下文（样式里的 isolation: isolate）。
 */
export function PageBackdrop() {
  const { theme, ornament } = useSkinInfo();
  if (!theme || !getOrnament(ornament)?.stage) return null;
  return (
    <ScrollThemeScope theme={theme} style={{ position: "absolute", inset: 0, zIndex: -1, pointerEvents: "none" }}>
      <div data-page-backdrop aria-hidden style={{ position: "absolute", inset: 0 }}>
        <StageLayers set="page" ornament={ornament}>
          <BackdropTexture kind={theme.backdrop.texture} ornament={ornament} />
        </StageLayers>
      </div>
    </ScrollThemeScope>
  );
}

/**
 * 画布浮岛跟主题（ADR-071 补充）：把主题色板推导出的 --isl-* 表面一组写到 .canvas-frame 的行内样式上。
 * 尺寸、潮域色、焦点环不在里面，始终取 tokens.css 的平台值。
 */
import type { CSSProperties } from "react";
import { deriveIslandTokens, islandStageOf, type IslandStage, type ThemeSpec } from "@actiwave/theme";

export function islandFrameProps(
  theme: ThemeSpec,
  stage: IslandStage = islandStageOf(theme),
): { "data-stage": IslandStage; style: CSSProperties } {
  return { "data-stage": stage, style: deriveIslandTokens(theme, stage) as CSSProperties };
}

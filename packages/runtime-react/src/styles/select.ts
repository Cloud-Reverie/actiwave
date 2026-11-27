/** 选角画面 */
import { clampLines, safe } from "../layout";
import type { Styles, StyleKit } from "./kit";

export function selectStyles({ t, glass }: StyleKit): Styles {
  return {
    selectLayer: { alignItems: "center", justifyContent: "center", gap: 28, background: t.selectBg },
    selectPrompt: { margin: 0, fontSize: 24, letterSpacing: 6 },
    candidates: { display: "flex", gap: 24, flexWrap: "wrap", justifyContent: "center", padding: "0 24px" },
    candidate: { width: 220, padding: 16, display: "flex", flexDirection: "column", alignItems: "center", gap: 10, background: glass(0.06), border: `1px solid ${glass(0.2)}`, borderRadius: 14, cursor: "pointer", color: t.ink, fontFamily: "inherit" },
    candidatePortrait: { width: 150, height: 200, borderRadius: 10, overflow: "hidden", background: glass(0.06), display: "flex", alignItems: "center", justifyContent: "center" },
    candidateImg: { width: "100%", height: "100%", objectFit: "cover" },
    candidatePlaceholder: { fontSize: 44, color: t.inkMute },
    candidateName: { fontSize: 19, letterSpacing: 3 },
    candidateIntro: { fontSize: 13, color: t.inkMute, lineHeight: 1.6, textAlign: "center" },
  };
}

/** 紧凑模式（手机横屏）覆盖：只改尺寸不改颜色 */
export const selectCompact: Styles = {
  selectLayer: { justifyContent: "center", gap: 10, paddingTop: safe.top("44px"), paddingBottom: safe.bottom("8px") },
  selectPrompt: { fontSize: 15, letterSpacing: 2, lineHeight: 1.5, padding: "0 64px", textAlign: "center", ...clampLines(2) },
  candidates: { flexWrap: "nowrap", overflowX: "auto", justifyContent: "safe center", gap: 12, maxWidth: "100%", padding: "4px 16px", scrollSnapType: "x mandatory" },
  candidate: { width: 168, flexShrink: 0, padding: 10, gap: 6, scrollSnapAlign: "center", borderRadius: 12 },
  candidatePortrait: { width: 96, height: 128 },
  candidateName: { fontSize: 16, letterSpacing: 2 },
  candidateIntro: { fontSize: 12, lineHeight: 1.5, ...clampLines(3) },
};

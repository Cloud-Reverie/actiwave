/** 章节结算（ADR-064 E5，设计稿「章节结算」「章节结算 · classic」）：头像、语音条与台词沿用回响（end.ts 的 echo*） */
import { safe } from "../layout";
import type { Styles, StyleKit } from "./kit";

export function recapStyles({ t, glass, hl }: StyleKit): Styles {
  const label: React.CSSProperties = { fontSize: 12, letterSpacing: 4, color: t.inkMute };
  return {
    recapLayer: { isolation: "isolate", alignItems: "center", justifyContent: "center", padding: `${safe.top("4vh")} 5vw ${safe.bottom("4vh")}`, background: t.endBg },
    recapPanel: { width: "min(880px, 92vw)", maxHeight: "100%", display: "flex", flexDirection: "column", fontFamily: t.font, color: t.ink },
    recapGlass: { background: glass(0.06), border: `1px solid ${hl(0.3)}`, borderRadius: 20, backdropFilter: "blur(12px)" },
    recapBody: { position: "relative", display: "flex", flexDirection: "column", gap: 26, padding: "36px 44px 30px", minHeight: 0, boxSizing: "border-box" },
    recapHead: { display: "flex", flexDirection: "column", alignItems: "center", gap: 8, textAlign: "center" },
    recapKicker: { margin: 0, fontSize: 13, letterSpacing: 8, textIndent: 8, color: t.inkMute },
    recapTitleRow: { display: "flex", alignItems: "center", justifyContent: "center", gap: 16, maxWidth: "100%" },
    recapTitle: { margin: 0, fontSize: 30, fontWeight: 600, letterSpacing: 6, textIndent: 6, overflowWrap: "anywhere" },
    recapFlourish: { flex: "none", width: 120, height: 14 },
    recapEpigraph: { margin: 0, fontSize: 14, lineHeight: 1.7, letterSpacing: 1, color: t.inkSoft },
    recapMain: { display: "flex", gap: 40, flex: "1 1 auto", minHeight: 0, overflowY: "auto" },
    recapSide: { width: 220, flex: "none", display: "flex", flexDirection: "column", gap: 22 },
    recapBlock: { display: "flex", flexDirection: "column", gap: 8 },
    recapBlockLabel: label,
    recapEvent: { fontSize: 20, lineHeight: 1.5, letterSpacing: 2, color: t.hl, overflowWrap: "anywhere" },
    recapBar: { height: 4, borderRadius: 2, background: hl(0.2), overflow: "hidden" },
    recapBarFill: { display: "block", height: 4, borderRadius: 2, background: t.hl },
    recapNote: { fontSize: 13, lineHeight: 1.6, color: t.inkSoft },
    recapChips: { display: "flex", flexWrap: "wrap", gap: 8 },
    recapChip: { padding: "3px 10px", fontSize: 13, color: t.ink, background: glass(0.06), border: `1px solid ${hl(0.35)}`, borderRadius: 999 },
    recapQuotes: { flex: 1, minWidth: 0, display: "flex", flexDirection: "column", gap: 14 },
    recapQuoteList: { listStyle: "none", margin: 0, padding: 0, display: "flex", flexDirection: "column", gap: 16 },
    recapQuote: { display: "flex", gap: 14, alignItems: "flex-start" },
    recapOpened: { margin: "-6px 0 0", display: "flex", alignItems: "center", justifyContent: "center", gap: 9, fontSize: 14.5, letterSpacing: 1, color: t.hl, textAlign: "center" },
    recapActions: { display: "flex", flexWrap: "wrap", justifyContent: "center", gap: 16 },
    recapBtn: { minWidth: 140, height: 44, padding: "0 28px", fontSize: 16, letterSpacing: 4, borderRadius: 999 },
    recapShapedBtn: { minWidth: 150, height: 48, padding: "0 36px", fontSize: 17, letterSpacing: "0.3em", textIndent: "0.3em" },

    // ---------- scroll（卷轴版，唐·宫阙）：人物与气泡左右交替 ----------
    recapScrollQuote: { display: "flex", gap: 16, alignItems: "center" },
    recapScrollWho: { flex: "none", display: "flex", flexDirection: "column", alignItems: "center", gap: 4, width: 64 },
    recapScrollName: { fontSize: 12, color: t.inkSoft, textAlign: "center", overflowWrap: "anywhere" },
    recapBubble: { minWidth: 0, display: "flex", alignItems: "center", gap: 14, padding: "10px 12px 10px 18px", background: glass(0.08), border: `1px solid ${hl(0.4)}`, borderRadius: 2 },
    recapBubbleText: { margin: 0, flex: "1 1 auto", minWidth: 0, fontSize: 16, lineHeight: 1.7, color: t.inkStrong, overflowWrap: "anywhere" },
  };
}

/** 紧凑模式（手机横屏）：只改尺寸不改颜色 */
export const recapCompact: Styles = {
  recapLayer: { padding: `${safe.top("6px")} 40px ${safe.bottom("6px")}` },
  recapPanel: { width: "min(760px, 94vw)" },
  recapBody: { gap: 8, padding: "10px 18px 10px" },
  recapHead: { gap: 2 },
  recapKicker: { fontSize: 11, letterSpacing: 4, textIndent: 4 },
  recapTitle: { fontSize: 20, letterSpacing: 3, textIndent: 3 },
  recapFlourish: { width: 60 },
  recapEpigraph: { fontSize: 12, lineHeight: 1.4 },
  recapMain: { gap: 18 },
  recapSide: { width: 220, gap: 8 },
  recapBlock: { gap: 4 },
  recapBlockLabel: { fontSize: 11, letterSpacing: 2 },
  recapEvent: { fontSize: 15, letterSpacing: 1 },
  recapNote: { fontSize: 12, lineHeight: 1.4 },
  recapChips: { gap: 4 },
  recapChip: { padding: "0 6px", fontSize: 11 },
  recapQuotes: { gap: 6 },
  recapQuoteList: { gap: 8 },
  recapQuote: { gap: 10 },
  recapOpened: { margin: 0, fontSize: 13, gap: 6 },
  recapActions: { gap: 8 },
  recapBtn: { minWidth: 110, height: 36, padding: "0 18px", fontSize: 14, letterSpacing: 2 },
  recapShapedBtn: { minWidth: 110, height: 38, padding: "0 24px", fontSize: 14, letterSpacing: "0.15em", textIndent: "0.15em" },
  recapScrollQuote: { gap: 10 },
  recapScrollWho: { width: 48, gap: 2 },
  recapScrollName: { fontSize: 11 },
  recapBubble: { gap: 8, padding: "6px 8px 6px 12px" },
  recapBubbleText: { fontSize: 13, lineHeight: 1.5 },
};

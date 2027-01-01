/** 选路页（ADR-097，设计稿「选路页 · 卡片式」） */
import { alpha } from "@actiwave/theme";
import { clampLines, safe } from "../layout";
import type { Styles, StyleKit } from "./kit";

export function routeStyles({ t, glass, hl, veil, overImage }: StyleKit): Styles {
  const slot: React.CSSProperties = { flex: "1 0 240px", minWidth: 240, maxWidth: 306, height: "min(408px, 100%)", minHeight: 0, borderRadius: 4, transition: "box-shadow .18s ease, transform .18s ease" };
  return {
    routeLayer: { isolation: "isolate", background: t.selectBg, paddingTop: safe.top("40px"), paddingBottom: safe.bottom("26px"), fontFamily: t.font, color: t.ink },
    // 标题、底部字压在纹样包全景上，上下各压暗（亮主题压亮）一段
    routeShade: { position: "absolute", inset: 0, zIndex: -1, pointerEvents: "none", background: `linear-gradient(180deg, ${alpha(t.bg, 0.62)} 0%, ${alpha(t.bg, 0.2)} 40%, ${alpha(t.bg, 0.7)} 100%)` },
    routeShadeDeep: { background: `linear-gradient(180deg, ${alpha(t.bg, 0.76)} 0%, ${alpha(t.bg, 0.4)} 40%, ${alpha(t.bg, 0.84)} 100%)` },
    routeBackdrop: { position: "absolute", inset: 0, zIndex: -2, width: "100%", height: "100%", objectFit: "cover", pointerEvents: "none" },
    routeHead: { flex: "none", padding: "0 280px", textAlign: "center" },
    routeKicker: { margin: 0, fontSize: 14, letterSpacing: 3, textIndent: 3, color: t.hl, ...overImage },
    routeTitle: { margin: "4px 0 0", fontSize: 36, lineHeight: 1.3, fontWeight: 600, letterSpacing: 8, textIndent: 8, color: t.ink, overflowWrap: "anywhere", ...overImage },
    routeNav: { position: "absolute", top: safe.top("28px"), right: safe.right("36px"), display: "flex", gap: 14, zIndex: 2 },
    routeNavBtn: { height: 44, padding: "0 18px", borderRadius: 22, border: `1px solid ${hl(0.6)}`, background: veil(0.72), color: t.ink, fontFamily: "inherit", fontSize: 14, letterSpacing: 1, cursor: "pointer" },

    // 一排卡片：放得下就居中，放不下横着滑
    routeCards: { flex: "1 1 auto", minHeight: 0, display: "flex", alignItems: "center", justifyContent: "safe center", gap: 26, padding: `26px ${safe.right("48px")} 26px ${safe.left("48px")}`, overflowX: "auto", overflowY: "hidden", scrollSnapType: "x proximity" },
    routeSlot: { ...slot, scrollSnapAlign: "center" },
    routeSlotOpen: { cursor: "pointer" },
    routeSlotHot: { boxShadow: `0 0 0 1px ${hl(0.8)}, 0 0 34px ${hl(0.34)}`, transform: "translateY(-3px)" },
    routeCard: { width: "100%", height: "100%", boxSizing: "border-box", fontFamily: t.font, color: t.ink },
    routeCardGlass: { background: veil(0.72), border: `1px solid ${glass(0.2)}`, borderRadius: 4, boxShadow: `0 16px 40px ${t.shadow}` },
    routeCardBody: { padding: 12, display: "flex", flexDirection: "column", overflow: "hidden" },
    // 窗口矮的时候先收图（各张一样高），字和按钮留全
    routePicture: { position: "relative", flex: "none", height: "clamp(72px, 24vh, 172px)", overflow: "hidden", background: glass(0.08), display: "flex", alignItems: "center", justifyContent: "center" },
    routeImg: { width: "100%", height: "100%", objectFit: "cover", display: "block" },
    routeImgLocked: { filter: "grayscale(1) brightness(.48)" },
    routeNoImg: { fontSize: 46, color: t.inkMute },
    routeBadge: { position: "absolute", left: 10, top: 10, padding: "4px 11px", fontSize: 13, letterSpacing: 1, lineHeight: 1.5, color: t.hl, background: veil(0.94), border: `1px solid ${t.hl}` },
    routeText: { flex: "1 0 auto", display: "flex", flexDirection: "column", gap: 7, padding: "15px 12px 10px" },
    routeName: { margin: 0, fontSize: 20, lineHeight: 1.35, fontWeight: 600, letterSpacing: 1.5, color: t.ink, ...clampLines(2) },
    routeNameLocked: { color: t.inkSoft },
    routeTeaser: { margin: 0, fontSize: 14.5, lineHeight: 1.7, color: t.inkSoft, textWrap: "pretty", ...clampLines(3) },
    routeFoot: { marginTop: "auto", paddingTop: 8, minHeight: 48, display: "flex", alignItems: "center", justifyContent: "center" },
    routeWhy: { display: "inline-flex", alignItems: "center", gap: 8, fontSize: 14.5, lineHeight: 1.5, color: t.inkSoft },
    // 形状按钮须写明高度（P-104）
    routeGo: { minWidth: 168, height: 46, padding: "0 32px", fontSize: 16.5, letterSpacing: 5, textIndent: 5 },
    routeGoRounded: { minWidth: 168, height: 44, padding: "0 24px", fontSize: 16, letterSpacing: 4, textIndent: 4, borderRadius: 999 },

    // 指着别的卡时退成次要按钮（只换颜色，border 与 borderColor 不来回增减）
    routeGoDim: { background: glass(0.08), borderColor: glass(0.25) },

    routeWalked: { flex: "none", display: "flex", alignItems: "center", justifyContent: "center", gap: 14, padding: "0 48px", fontSize: 14.5, letterSpacing: 1, color: t.ink, whiteSpace: "nowrap", overflow: "hidden", ...overImage },
    routeWalkedLabel: { color: t.inkSoft },
    routeWalkedItem: { display: "inline-flex", alignItems: "center", gap: 8 },
    routeWalkedLine: { width: 46, height: 2, marginRight: 6, background: t.hl },
    routeGem: { flex: "none", display: "inline-block", width: 10, height: 10, transform: "rotate(45deg)", background: t.accent, border: `1px solid ${t.hl}`, boxSizing: "border-box" },
    routeGemArt: { flex: "none", display: "block", width: 20, height: 20 },

    // 不能回头的提醒
    routeCloses: { display: "flex", flexWrap: "wrap", justifyContent: "center", gap: 12, margin: "16px 0 14px" },
    routePlace: { display: "inline-flex", alignItems: "center", justifyContent: "center", padding: "6px 16px", boxSizing: "border-box", fontSize: 15, letterSpacing: 1, color: t.ink, background: glass(0.08), border: `1px solid ${hl(0.45)}`, borderRadius: 999 },
  };
}

/** 紧凑模式（手机横屏）：标题靠左、去掉底部一行，把高度留给卡片 */
export const routeCompact: Styles = {
  routeLayer: { paddingTop: safe.top("14px"), paddingBottom: safe.bottom("8px") },
  routeHead: { padding: "0 220px 0 48px", textAlign: "left" },
  routeKicker: { fontSize: 12.5, letterSpacing: 1.5, textIndent: 0 },
  routeTitle: { margin: "1px 0 0", fontSize: 24, letterSpacing: 4, textIndent: 0, ...clampLines(1) },
  routeNav: { top: safe.top("12px"), right: safe.right("40px"), gap: 10 },
  routeNavBtn: { padding: "0 13px", fontSize: 13 },
  routeCards: { gap: 14, padding: `12px ${safe.right("48px")} 12px ${safe.left("48px")}` },
  routeSlot: { flex: "0 0 246px", minWidth: 246, height: "min(262px, 100%)" },
  routeCardBody: { padding: 8 },
  routePicture: { height: "clamp(48px, 25vh, 98px)" },
  routeNoImg: { fontSize: 30 },
  routeBadge: { left: 6, top: 6, padding: "2px 9px", fontSize: 12.5 },
  routeText: { gap: 3, padding: "8px 8px 4px" },
  routeName: { fontSize: 17, letterSpacing: 1, ...clampLines(1) },
  routeTeaser: { fontSize: 13.5, lineHeight: 1.5, ...clampLines(2) },
  routeFoot: { paddingTop: 4, minHeight: 44 },
  routeWhy: { fontSize: 13.5, gap: 6 },
  routeGo: { minWidth: 150, height: 44, padding: "0 26px", fontSize: 15.5, letterSpacing: 4, textIndent: 4 },
  routeGoRounded: { minWidth: 140, height: 44, fontSize: 15 },
  routeCloses: { gap: 8, margin: "10px 0 8px" },
  routePlace: { padding: "4px 14px", fontSize: 14 },
};

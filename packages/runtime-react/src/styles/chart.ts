/** 地图式选路页与回廊的路线图（ADR-097，设计稿「选路页 · 航海图」「剧情回廊 · 航线」） */
import { alpha, mix } from "@actiwave/theme";
import { clampLines, safe } from "../layout";
import type { Styles, StyleKit } from "./kit";

export function chartStyles({ t, glass, hl, veil, overFootage }: StyleKit): Styles {
  // 线画在作者自己的底图上，图多亮多暗都不一定：亮线压一道贴边的暗线（亮主题反过来）
  const line: React.CSSProperties = { fill: "none", strokeLinecap: "round", strokeLinejoin: "round", vectorEffect: "non-scaling-stroke" };
  const bright = mix(t.hl, t.captionInk, 0.5);
  const warm = mix(t.hl, t.inkStrong, t.mode === "dark" ? 0.25 : 0);
  return {
    chart: { position: "absolute", inset: 0, overflow: "hidden", background: t.bg },
    chartFill: { position: "absolute", inset: "-4%", width: "108%", height: "108%", objectFit: "cover", filter: "blur(22px) brightness(.72)", pointerEvents: "none" },
    chartMove: { position: "absolute", inset: 0, transition: "transform .3s ease" },
    chartPicture: { position: "absolute", objectFit: "cover", display: "block", pointerEvents: "none" },
    chartLines: { position: "absolute", display: "block", overflow: "visible", pointerEvents: "none" },
    chartWalkedEdge: { ...line, stroke: alpha(t.captionEdge, 0.6), strokeWidth: 7 },
    chartWalked: { ...line, stroke: mix(t.hl, t.captionInk, 0.2), strokeWidth: 2.8 },
    chartOpen: { ...line, stroke: bright, strokeWidth: 2.4, strokeDasharray: "2 7.5", opacity: 0.88, filter: `drop-shadow(0 0 1.5px ${t.captionEdge})` },
    chartFaint: { opacity: 0.28 },
    // pathLength = 1 时 non-scaling-stroke 会让虚线按屏幕长度算，画的过程就对不上了，所以这一条随图缩放
    chartSail: { ...line, vectorEffect: "none", stroke: mix(t.hl, t.captionInk, 0.7), strokeWidth: 3.6, strokeDasharray: "1 1", strokeDashoffset: 1 },

    chartHit: { position: "absolute", display: "block", margin: 0, padding: 0, border: 0, background: "transparent", color: "inherit", fontFamily: "inherit", cursor: "pointer" },
    chartGlow: { borderRadius: "50%", background: `radial-gradient(circle, ${alpha(warm, 0.72)} 34%, ${alpha(warm, 0.24)} 56%, ${alpha(warm, 0)} 70%)` },
    chartSealShadow: { filter: `drop-shadow(0 5px 10px ${t.shadow})` },
    chartSealFar: { opacity: 0.78 },
    chartSealShut: { opacity: 0.6, filter: "grayscale(1)" },
    chartRing: { boxSizing: "border-box", borderRadius: "50%", background: veil(0.86), border: `3px solid ${hl(0.6)}` },
    chartRingLit: { borderColor: t.hl },
    chartGlass: { borderRadius: "50%", overflow: "hidden", display: "flex", alignItems: "center", justifyContent: "center", fontSize: 22, fontWeight: 600, color: t.hl, background: veil(0.5) },
    chartGlassImg: { width: "100%", height: "100%", objectFit: "cover", display: "block" },
    chartMark: { display: "flex", alignItems: "center", justifyContent: "center", fontWeight: 600, color: t.ink },
    chartPicked: { boxSizing: "border-box", borderRadius: "50%", border: `2px solid ${bright}` },
    chartTagLine: { position: "absolute", left: -140, width: 280, display: "flex", justifyContent: "center" },
    chartTag: { position: "relative", isolation: "isolate", boxSizing: "border-box", maxWidth: 280, padding: "0 16px", display: "inline-flex", alignItems: "center", fontSize: 15, letterSpacing: 1.5, whiteSpace: "nowrap", color: t.ink, background: veil(0.86), border: `1px solid ${hl(0.45)}`, borderRadius: 999 },
    chartTagOn: { borderColor: t.hl },
    chartTagArt: { background: "none", border: 0, borderRadius: 0, color: t.inkStrong },
    chartCaption: { position: "absolute", left: -120, width: 240, display: "block", textAlign: "center", fontSize: 14, letterSpacing: 1, lineHeight: 1.45, ...overFootage },
    chartCaptionPast: { color: bright },
    chartNote: { fontSize: 12.5, letterSpacing: 0.5, color: alpha(t.captionInk, 0.84) },
    chartVessel: { position: "absolute", display: "block", overflow: "visible", filter: `drop-shadow(0 3px 5px ${t.shadow})` },

    // ---------- 选路页 ----------
    routeMapLayer: { padding: 0 },
    routeMapStage: { position: "absolute", inset: 0 },
    routeMapShade: { position: "absolute", left: 0, right: 0, top: 0, height: 210, pointerEvents: "none", background: `linear-gradient(180deg, ${alpha(t.bg, 0.86)}, ${alpha(t.bg, 0)})` },
    routeMapHead: { position: "absolute", left: safe.left("44px"), top: safe.top("34px"), right: safe.right("300px"), pointerEvents: "none" },
    routeMapTitle: { fontSize: 38, letterSpacing: 7, textIndent: 0 },
    routeMapCard: { position: "absolute", zIndex: 8, width: 332, boxSizing: "border-box" },
    routeMapCardGlass: { background: veil(0.94), border: `1px solid ${hl(0.5)}` },
    routeMapCardBody: { padding: 12, display: "flex", flexDirection: "column" },
    routeMapPicture: { position: "relative", flex: "none", height: 164, overflow: "hidden", background: glass(0.08), display: "flex", alignItems: "center", justifyContent: "center" },
    routeMapClose: { position: "absolute", right: 7, top: 7, width: 44, height: 44, padding: 0, display: "flex", alignItems: "center", justifyContent: "center", borderRadius: "50%", border: `1px solid ${hl(0.5)}`, background: veil(0.86), color: t.ink, fontSize: 16, cursor: "pointer" },
    routeMapText: { display: "flex", flexDirection: "column", gap: 7, padding: "14px 12px 8px" },
    routeSheet: { position: "absolute", zIndex: 8, top: 0, right: 0, bottom: 0, width: 330, boxSizing: "border-box", display: "flex", flexDirection: "column", overflowY: "auto" },
    routeSheetGlass: { borderRadius: 0, borderTop: 0, borderRight: 0, borderBottom: 0 },

    // 没放上图的几处，收在左下角
    routeAside: { position: "absolute", left: safe.left("40px"), bottom: safe.bottom("44px"), zIndex: 5, width: 336, maxHeight: "44%", display: "flex", flexDirection: "column" },
    routeAsideTitle: { flex: "none", margin: "0 0 7px", fontSize: 14, letterSpacing: 3, ...overFootage, color: t.hl },
    routeAsideList: { minHeight: 0, display: "flex", flexDirection: "column", gap: 10, overflowY: "auto", padding: 4, margin: -4 },
    routeAsideItem: { flex: "none", width: "100%", boxSizing: "border-box", textAlign: "left", fontFamily: t.font, color: t.ink, cursor: "pointer" },
    routeAsideOpen: { filter: `drop-shadow(0 0 9px ${alpha(warm, 0.6)})` },
    routeAsideBody: { padding: "9px 12px 9px 9px", display: "flex", alignItems: "center", gap: 14 },
    routeAsidePicture: { flex: "none", width: 104, height: 66, overflow: "hidden", borderRadius: 3, background: glass(0.08), display: "flex", alignItems: "center", justifyContent: "center", fontSize: 24, color: t.inkMute },
    routeImgSeen: { filter: "brightness(.7)" },
    routeAsideText: { minWidth: 0, display: "flex", flexDirection: "column", gap: 4 },
    routeAsideName: { fontSize: 16.5, lineHeight: 1.35, fontWeight: 600, letterSpacing: 1.5, color: t.ink, ...clampLines(1) },
    routeAsideNote: { display: "flex", alignItems: "center", gap: 6, fontSize: 13.5, lineHeight: 1.45, color: t.inkSoft },
    routeAsideNoteOpen: { color: t.ink },
  };
}

/** 紧凑模式（手机横屏）：地点小一号，介绍卡占右边一栏 */
export const chartCompact: Styles = {
  chartTag: { fontSize: 13.5, letterSpacing: 1, padding: "0 12px" },
  chartCaption: { fontSize: 13, letterSpacing: 0.5 },
  chartNote: { fontSize: 12 },
  chartGlass: { fontSize: 18 },
  routeMapShade: { height: 120 },
  routeMapHead: { left: safe.left("48px"), top: safe.top("14px"), right: safe.right("230px") },
  routeMapTitle: { fontSize: 24, letterSpacing: 4 },
  routeMapCardBody: { padding: 10, flex: "1 0 auto", boxSizing: "border-box" },
  routeMapPicture: { height: "clamp(84px, 34vh, 150px)" },
  routeMapText: { flex: "1 0 auto", gap: 5, padding: "10px 8px 6px" },
  routeSheet: { paddingRight: "env(safe-area-inset-right, 0px)" },
  routeAside: { left: safe.left("44px"), bottom: safe.bottom("14px"), width: 236, maxHeight: "52%" },
  routeAsideTitle: { margin: "0 0 4px", fontSize: 12.5, letterSpacing: 1.5 },
  routeAsideList: { gap: 6 },
  routeAsideBody: { padding: "5px 9px 5px 5px", gap: 10 },
  routeAsidePicture: { width: 64, height: 44, fontSize: 18 },
  routeAsideName: { fontSize: 14.5, letterSpacing: 0.5 },
  routeAsideNote: { fontSize: 12.5 },
};

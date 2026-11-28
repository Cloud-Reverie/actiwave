/** 剧情回廊（规格 §8）：长卷用作品主题的内容层变量，四周的栏与卡片用播放器配色 */
import { alpha } from "@actiwave/theme";
import { safe } from "../layout";
import type { Styles, StyleKit } from "./kit";

export function galleryStyles({ t, veil, glass, hl }: StyleKit): Styles {
  return {
    galLayer: { position: "absolute", inset: 0, overflow: "hidden", background: t.bg },
    galMap: { position: "absolute", top: 0, left: 0, right: 0, bottom: 0 },
    galTop: { position: "absolute", top: safe.top("14px"), left: safe.left("16px"), right: safe.right("16px"), display: "flex", alignItems: "center", gap: 14, zIndex: 3, pointerEvents: "none" },
    galBack: { pointerEvents: "auto", flex: "none", width: 42, height: 42, borderRadius: 21, border: `1px solid ${glass(0.25)}`, background: veil(0.7), color: t.ink, cursor: "pointer", fontSize: 18, lineHeight: 1, backdropFilter: "blur(8px)", fontFamily: "inherit" },
    galHeading: { pointerEvents: "auto", minWidth: 0, padding: "6px 14px", borderRadius: 12, background: veil(0.62), backdropFilter: "blur(8px)" },
    galTitle: { margin: 0, fontSize: 24, fontWeight: 700, letterSpacing: 2, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" },
    galSub: { margin: "2px 0 0", fontSize: 12, color: t.inkSoft, letterSpacing: 1, display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" },
    galLineBtn: { padding: "1px 8px", fontSize: 12, borderRadius: 999, border: `1px solid ${glass(0.22)}`, background: "transparent", color: t.inkSoft, cursor: "pointer", fontFamily: "inherit" },
    galLineBtnActive: { borderColor: t.hl, color: t.hl, background: hl(0.12) },
    galSpacer: { flex: 1 },
    galPill: { pointerEvents: "auto", flex: "none", padding: "7px 14px", borderRadius: 999, fontSize: 13, background: veil(0.7), border: `1px solid ${glass(0.18)}`, color: t.ink, backdropFilter: "blur(8px)", whiteSpace: "nowrap" },
    galPrimary: { pointerEvents: "auto", flex: "none", padding: "9px 18px", borderRadius: 999, fontSize: 14, letterSpacing: 1, border: `1px solid ${t.hl}`, background: `linear-gradient(90deg,${hl(0.32)},${hl(0.14)})`, color: t.ink, cursor: "pointer", whiteSpace: "nowrap", backdropFilter: "blur(8px)", fontFamily: "inherit" },
    galLegend: { position: "absolute", left: safe.left("16px"), bottom: 176, zIndex: 2, display: "flex", gap: 12, padding: "6px 12px", borderRadius: 10, fontSize: 11, color: t.inkSoft, background: veil(0.6), backdropFilter: "blur(6px)" },
    galLegendItem: { display: "inline-flex", alignItems: "center", gap: 6 },

    // 详情卡与竖屏抽屉走 PlayerPanel（B1）：外层定位、glass 底板、内容区排版三份，glass 时合并即改版前的样子
    galCard: { position: "absolute", top: safe.top("72px"), right: safe.right("16px"), width: 360, maxHeight: "calc(100% - 72px - 176px)", zIndex: 3 },
    galCardGlass: { borderRadius: 16, background: veil(0.86), border: `1px solid ${glass(0.16)}`, boxShadow: `0 16px 48px ${t.shadow}`, backdropFilter: "blur(14px)" },
    galCardBody: { overflowY: "auto", padding: 16, display: "flex", flexDirection: "column", gap: 12 },
    galThumbBox: { position: "relative", aspectRatio: "16 / 9", borderRadius: 10, overflow: "hidden", background: glass(0.08), display: "flex", alignItems: "center", justifyContent: "center", color: t.inkMute, fontSize: 32 },
    galThumb: { width: "100%", height: "100%", objectFit: "cover" },
    galThumbVeiled: { filter: "blur(14px) brightness(.55)", transform: "scale(1.15)" },
    galTag: { position: "absolute", left: 8, top: 8, padding: "2px 10px", borderRadius: 999, fontSize: 12, background: t.hl, color: t.mode === "dark" ? t.bg : "#ffffff", fontWeight: 600 },
    galSceneTitle: { margin: 0, fontSize: 19, fontWeight: 700, letterSpacing: 1 },
    galSceneNo: { margin: "2px 0 0", fontSize: 12, color: t.inkMute, letterSpacing: 1 },
    galSummary: { margin: 0, fontSize: 14, lineHeight: 1.7, color: t.inkSoft },
    galSection: { margin: 0, fontSize: 12, color: t.inkMute, letterSpacing: 2 },
    galOption: { display: "flex", gap: 8, alignItems: "baseline", padding: "8px 10px", borderRadius: 9, fontSize: 13, lineHeight: 1.5, background: glass(0.05), border: `1px solid ${glass(0.12)}` },
    galOptionMine: { borderColor: t.hl, background: hl(0.12) },
    galMine: { marginLeft: "auto", flex: "none", fontSize: 11, color: t.hl, fontWeight: 600 },
    galChips: { display: "flex", flexWrap: "wrap", gap: 6 },
    galChip: { padding: "3px 10px", borderRadius: 999, fontSize: 12, border: `1px solid ${glass(0.18)}`, color: t.inkSoft },
    galChipReached: { borderColor: t.hl, color: t.hl, background: hl(0.1) },
    galActions: { display: "flex", gap: 8, marginTop: 4 },
    galAction: { flex: 1, minHeight: 40, padding: "8px 10px", borderRadius: 10, fontSize: 14, letterSpacing: 1, border: `1px solid ${glass(0.25)}`, background: glass(0.08), color: t.ink, cursor: "pointer", fontFamily: "inherit" },
    galActionPrimary: { borderColor: t.hl, background: `linear-gradient(90deg,${hl(0.3)},${hl(0.12)})` },
    galNote: { margin: 0, fontSize: 12, lineHeight: 1.6, color: t.inkMute },

    galStrip: { position: "absolute", left: 0, right: 0, bottom: 0, height: safe.bottom("160px"), zIndex: 3, display: "flex", gap: 14, alignItems: "stretch", padding: `12px ${safe.right("16px")} ${safe.bottom("12px")} ${safe.left("16px")}`, background: `linear-gradient(180deg,transparent,${veil(0.82)} 26%)`, boxSizing: "border-box" },
    galStripBody: { flex: 1, minWidth: 0, display: "flex", flexDirection: "column", gap: 8 },
    galEndings: { display: "flex", gap: 12, overflowX: "auto", paddingBottom: 4, scrollSnapType: "x mandatory" },
    galEnding: { position: "relative", flex: "none", width: 200, height: 112, borderRadius: 12, overflow: "hidden", border: `1px solid ${glass(0.18)}`, background: glass(0.08), scrollSnapAlign: "start", cursor: "pointer", padding: 0, color: t.ink, fontFamily: "inherit", textAlign: "left" },
    galEndingReached: { borderColor: t.hl, boxShadow: `0 0 18px ${hl(0.35)}` },
    galEndingImg: { position: "absolute", inset: 0, width: "100%", height: "100%", objectFit: "cover" },
    galEndingShade: { position: "absolute", inset: 0, background: `linear-gradient(180deg,transparent 35%,${alpha(t.surface, 0.88)})` },
    galEndingQ: { position: "absolute", inset: 0, display: "flex", alignItems: "center", justifyContent: "center", fontSize: 34, color: t.inkMute },
    galEndingName: { position: "absolute", left: 10, right: 10, bottom: 22, fontSize: 14, fontWeight: 600, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" },
    galEndingState: { position: "absolute", left: 10, bottom: 6, fontSize: 11, color: t.inkMute },
    galProgress: { flex: "none", width: 250, display: "flex", gap: 12, alignItems: "center", padding: "10px 14px", borderRadius: 12, background: veil(0.6), border: `1px solid ${glass(0.14)}` },

    galDim: { position: "absolute", inset: 0, zIndex: 4, background: alpha("#000000", 0.45) },
    galDrawer: { position: "absolute", left: 0, right: 0, bottom: 0, zIndex: 5, maxHeight: "74%" },
    galDrawerGlass: { borderRadius: "18px 18px 0 0", background: veil(0.96), boxShadow: `0 -12px 40px ${t.shadow}` },
    galDrawerBody: { overflowY: "auto", padding: `10px 16px ${safe.bottom("16px")}`, display: "flex", flexDirection: "column", gap: 12 },
    galGrip: { alignSelf: "center", width: 40, height: 4, borderRadius: 2, background: glass(0.3) },
  };
}

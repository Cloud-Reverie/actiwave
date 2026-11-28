/** 标题画面 */
import { alpha } from "@actiwave/theme";
import { clampLines, safe } from "../layout";
import type { Styles, StyleKit } from "./kit";

export function titleStyles({ t, veil, glass, hl, overImage }: StyleKit): Styles {
  const entry: React.CSSProperties = { display: "flex", alignItems: "center", gap: 16, width: "min(400px, 34vw)", padding: "10px 2px", background: "none", border: 0, borderBottom: `1px solid ${hl(0.45)}`, color: t.ink, fontFamily: "inherit", cursor: "pointer", textAlign: "left", ...overImage };
  const mark: React.CSSProperties = { position: "absolute", top: -6, width: 12, height: 12, transform: "rotate(45deg)", boxSizing: "border-box" };
  return {
    // ---------- menu / poster（ADR-061） ----------
    menuLayer: { background: t.titleBg, overflow: "hidden" },
    menuFade: { position: "absolute", inset: 0, background: `linear-gradient(90deg, ${alpha(t.bg, 0.92)} 0%, ${alpha(t.bg, 0.4)} 45%, ${alpha(t.bg, 0)} 100%), linear-gradient(0deg, ${alpha(t.bg, 0.7)} 0%, ${alpha(t.bg, 0)} 35%)` },
    menuLeft: { position: "absolute", left: safe.left("clamp(28px, 6.8vw, 140px)"), top: safe.top("clamp(28px, 9.5vh, 120px)"), display: "flex", flexDirection: "column", maxWidth: "48vw" },
    menuTitle: { margin: 0, fontSize: "clamp(44px, 6.6vw, 128px)", lineHeight: 1.05, letterSpacing: "0.08em", fontWeight: 600, color: t.ink, textShadow: `0 0 24px ${hl(0.3)}` },
    menuMeta: { margin: "14px 0 0 4px", fontSize: "clamp(13px, 1.05vw, 22px)", letterSpacing: "0.25em", color: t.inkSoft, ...overImage },
    menuNav: { marginTop: "clamp(24px, 7vh, 80px)", display: "flex", flexDirection: "column", gap: "clamp(8px, 2.2vh, 24px)" },
    menuEntry: entry,
    menuEntryHover: { ...entry, color: t.inkStrong, borderBottomColor: t.hl },
    menuEntryLabel: { fontSize: "clamp(22px, 2.5vw, 48px)", letterSpacing: "0.3em", whiteSpace: "nowrap" },
    menuEntryCount: { marginLeft: "auto", fontSize: "clamp(13px, 1.05vw, 22px)", letterSpacing: 1, color: t.inkSoft, whiteSpace: "nowrap", flexShrink: 0 },
    menuSys: { position: "absolute", top: safe.top("24px"), right: safe.right("32px"), display: "flex", gap: 20, zIndex: 2 },
    menuSysBtn: { display: "flex", flexDirection: "column", alignItems: "center", gap: 4, padding: 0, background: "none", border: 0, color: t.ink, fontFamily: "inherit", fontSize: 12, letterSpacing: 2, cursor: "pointer", ...overImage },
    menuExploreDock: { position: "absolute", left: safe.left("clamp(28px, 6.8vw, 140px)"), bottom: safe.bottom("clamp(24px, 7.5vh, 80px)"), width: "min(420px, 34vw)" },
    menuExplore: { width: "100%" },
    menuExploreHead: { display: "flex", justifyContent: "space-between", fontSize: 14, letterSpacing: 2, color: t.ink, ...overImage },
    menuExplorePct: { color: t.hl },
    menuBar: { position: "relative", marginTop: 12, height: 4, background: glass(0.18), borderRadius: 2 },
    menuBarFill: { height: 4, background: `linear-gradient(90deg, ${hl(0.7)}, ${t.hl})`, borderRadius: 2 },
    menuBarMark: { ...mark, background: t.bg, border: `2px solid ${t.hl}` },
    menuBarMarkOn: { ...mark, background: t.hl, border: `2px solid ${t.bg}` },
    menuExploreText: { margin: "14px 0 0", fontSize: 12, letterSpacing: 1, color: t.inkSoft, ...overImage },
    menuResumeDock: { position: "absolute", right: safe.right("clamp(28px, 5.6vw, 120px)"), bottom: safe.bottom("clamp(24px, 7.5vh, 80px)") },
    menuResume: { display: "flex", flexDirection: "column", gap: 14 },
    menuResumeText: { margin: 0, fontSize: "clamp(13px, 1.15vw, 24px)", letterSpacing: "0.2em", color: t.ink, ...overImage },
    menuContinue: { width: "clamp(240px, 26vw, 480px)", height: "clamp(60px, 6vw, 108px)", fontSize: "clamp(26px, 2.8vw, 52px)", letterSpacing: "0.45em", textIndent: "0.45em" },
    menuContinueRounded: { minWidth: 260, padding: "16px 36px", fontSize: 22 },
    menuNewGame: { padding: "4px 0", background: "none", border: 0, color: t.inkSoft, fontFamily: "inherit", fontSize: 14, letterSpacing: "0.3em", textDecoration: "underline", textUnderlineOffset: 5, cursor: "pointer", ...overImage },
    posterFade: { position: "absolute", inset: 0, background: `linear-gradient(180deg, ${alpha(t.bg, 0.55)} 0%, ${alpha(t.bg, 0)} 35%, ${alpha(t.bg, 0)} 50%, ${alpha(t.bg, 0.88)} 100%)` },
    posterHead: { position: "absolute", left: 0, right: 0, top: safe.top("14vh"), textAlign: "center" },
    posterTitle: { margin: 0, fontSize: "clamp(44px, 6vw, 120px)", letterSpacing: "0.12em", fontWeight: 600, color: t.ink, textShadow: `0 2px 24px ${alpha(t.bg, 0.8)}` },
    posterDock: { position: "absolute", left: 0, right: 0, bottom: safe.bottom("clamp(20px, 6vh, 72px)"), display: "flex", flexDirection: "column", alignItems: "center", gap: 18 },
    posterLinks: { display: "flex", gap: 28 },

    titleLayer: { alignItems: "center", justifyContent: "center", padding: `${safe.top("0px")} ${safe.right("0px")} ${safe.bottom("0px")} ${safe.left("0px")}`, background: t.titleBg },
    cover: { position: "absolute", inset: 0, width: "100%", height: "100%", objectFit: "cover", opacity: 0.55, filter: "saturate(0.9)" },
    coverFallback: { position: "absolute", inset: 0, background: t.coverGlow },
    // 经典标题面板走 PlayerPanel（B1）：外层、glass 底板、内容区三份，glass 时合并即改版前的样子
    titlePanel: { position: "relative", textAlign: "center", maxWidth: "80vw" },
    titlePanelGlass: { background: veil(0.55), borderRadius: 16, backdropFilter: "blur(6px)" },
    titlePanelBody: { padding: "32px 40px" },
    // 经典标题的按钮列等宽：作品自定义的图鉴名较长时，其他按钮跟着一起变宽（默认名都在 220 以内，不变）
    titleMenu: { width: "fit-content", marginInline: "auto", alignItems: "stretch" },
    gameTitle: { margin: "0 0 12px", fontSize: 40, letterSpacing: 6 },
    synopsis: { margin: "0 0 24px", color: t.inkSoft, maxWidth: 460, lineHeight: 1.8 },
  };
}

/** 紧凑模式（手机横屏）覆盖：只改尺寸不改颜色 */
export const titleCompact: Styles = {
  menuLeft: { left: safe.left("24px"), top: safe.top("16px"), maxWidth: "52vw" },
  menuTitle: { fontSize: 34 },
  menuMeta: { marginTop: 6, fontSize: 11, letterSpacing: "0.12em" },
  menuNav: { marginTop: 12, gap: 2 },
  menuEntry: { width: "min(300px, 44vw)", padding: "6px 2px", gap: 10, minHeight: 40 },
  menuEntryHover: { width: "min(300px, 44vw)", padding: "6px 2px", gap: 10, minHeight: 40 },
  menuEntryLabel: { fontSize: 17, letterSpacing: "0.18em" },
  // 紧凑模式按钮横排换行，宽度各自随字
  titleMenu: { width: "auto", marginInline: 0, alignItems: "center" },
  menuEntryCount: { fontSize: 12 },
  menuSys: { top: safe.top("10px"), right: safe.right("14px") },
  menuExploreDock: { left: safe.left("24px"), bottom: safe.bottom("14px"), width: "min(260px, 40vw)" },
  menuExploreHead: { fontSize: 12 },
  menuBar: { marginTop: 8 },
  menuExploreText: { marginTop: 8, fontSize: 11 },
  menuResumeDock: { right: safe.right("20px"), bottom: safe.bottom("14px") },
  menuResume: { gap: 6 },
  menuResumeText: { fontSize: 12, letterSpacing: "0.08em", maxWidth: "44vw", textAlign: "right" },
  menuContinue: { width: 200, height: 50, fontSize: 22, letterSpacing: "0.3em", textIndent: "0.3em" },
  menuContinueRounded: { minWidth: 180, padding: "10px 24px", fontSize: 18 },
  menuNewGame: { fontSize: 12, letterSpacing: "0.15em", minHeight: 32 },
  posterHead: { top: safe.top("8vh") },
  posterTitle: { fontSize: 36 },
  posterDock: { bottom: safe.bottom("12px"), gap: 8 },
  posterLinks: { gap: 16 },
  titlePanel: { maxWidth: "min(560px, 86vw)", maxHeight: "86%" },
  titlePanelGlass: { borderRadius: 12 },
  titlePanelBody: { padding: "14px 22px", overflowY: "auto" },
  gameTitle: { fontSize: 26, letterSpacing: 4, marginBottom: 6 },
  synopsis: { fontSize: 13, lineHeight: 1.6, marginBottom: 12, ...clampLines(3) },
};

/** 标题画面 */
import { alpha, mix } from "@actiwave/theme";
import { clampLines, safe } from "../layout";
import type { Styles, StyleKit } from "./kit";

export function titleStyles({ t, veil, glass, hl, overImage }: StyleKit): Styles {
  // minWidth 0:横排(poster 底部一排)放不下时入口能收窄,名字再由 FitGroup 统一缩字号
  const entry: React.CSSProperties = { display: "flex", alignItems: "center", gap: 16, width: "min(400px, 34vw)", minWidth: 0, padding: "10px 2px", background: "none", border: 0, borderBottom: `1px solid ${hl(0.45)}`, color: t.ink, fontFamily: "inherit", cursor: "pointer", textAlign: "left", ...overImage };
  const mark: React.CSSProperties = { position: "absolute", top: -6, width: 12, height: 12, transform: "rotate(45deg)", boxSizing: "border-box" };
  // framed（ADR-072）：入口是名牌外形，宽度写死、高度必须写明（P-104）；内容区比名牌窄出端饰与内框
  // 宽高比 4.6（设计稿铭牌 333 × 86 再留出右侧计数），宽跟着高走；图标、字号也按高度算，任何屏幕下比例一致、不压端饰
  const framedW = "clamp(258px, min(48.3vh, 28.5vw), 405px)";
  const framedH = "clamp(56px, min(10.5vh, 6.2vw), 88px)";
  const framedBtnH = "clamp(64px, min(12.5vh, 7vw), 120px)";
  const framedEntry: React.CSSProperties = { width: framedW, height: framedH, transition: "filter .18s ease" };
  const framedRounded: React.CSSProperties = { display: "flex", alignItems: "center", width: framedW, height: framedH, padding: 0, color: t.ink, background: veil(0.7), border: `1px solid ${hl(0.6)}`, borderRadius: 10, fontFamily: "inherit", cursor: "pointer" };
  // 铜框（framed 的图标方框与探索度条）：亮—本色—暗—本色—亮的光带，同名牌的金属质感
  const brass = `linear-gradient(180deg, ${mix(t.hl, "#ffffff", 0.5)}, ${t.hl} 30%, ${mix(t.hl, "#000000", 0.45)} 52%, ${t.hl} 70%, ${mix(t.hl, "#ffffff", 0.35)}) 1`;
  const gem: React.CSSProperties = { width: 7, height: 7, transform: "rotate(45deg)", background: t.hl, flexShrink: 0 };
  const fmark: React.CSSProperties = { position: "absolute", top: "50%", marginTop: -6, width: 12, height: 12, transform: "rotate(45deg)", boxSizing: "border-box" };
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
    posterLinks: { display: "flex", gap: 28, maxWidth: "calc(100% - 48px)" },

    // ---------- framed（ADR-072） ----------
    framedTitle: { margin: 0, fontSize: "clamp(44px, 6.2vw, 120px)", lineHeight: 1.05, letterSpacing: "0.06em", fontWeight: 600, color: t.ink, textShadow: `0 0 2px ${alpha(t.bg, 0.9)}, 0 0 28px ${hl(0.35)}` },
    framedMeta: { display: "flex", alignItems: "center", gap: 14, margin: "16px 0 0", fontSize: "clamp(15px, 1.2vw, 24px)", letterSpacing: "0.2em", color: t.ink, whiteSpace: "nowrap", ...overImage },
    framedHead: { display: "flex", flexDirection: "column", alignSelf: "flex-start", maxWidth: "100%" },
    framedRule: { display: "inline-flex", alignItems: "center", flex: "1 1 72px", minWidth: 24 },
    framedRuleLine: { flex: 1, height: 1, background: `linear-gradient(90deg, ${t.hl}, ${hl(0.15)})` },
    framedRuleGem: gem,
    framedNav: { marginTop: "clamp(24px, 6.5vh, 76px)", display: "flex", flexDirection: "column", gap: "clamp(10px, 2.4vh, 26px)" },
    framedEntry,
    framedEntryHover: { ...framedEntry, filter: `drop-shadow(0 0 10px ${hl(0.55)})` },
    framedEntryRounded: framedRounded,
    framedEntryRoundedHover: { ...framedRounded, background: t.accent, color: t.onAccent, borderColor: t.hl, boxShadow: `0 0 16px ${hl(0.45)}` },
    // 名牌内容区：左边让出端饰（约半个高度）与内框，图标、名字、计数一行排开
    framedEntryBody: { display: "flex", alignItems: "center", gap: `calc(${framedH} * 0.17)`, width: `calc(${framedW} - ${framedH} * 1.5)`, textAlign: "left" },
    framedIcon: { display: "inline-flex", alignItems: "center", justifyContent: "center", padding: 4, border: "2px solid", borderImage: brass, outline: `1px solid ${hl(0.35)}`, outlineOffset: 2, background: `linear-gradient(180deg, ${alpha(t.bg, 0.3)}, ${alpha(t.bg, 0.7)})`, boxShadow: `0 1px 2px ${alpha("#000000", 0.6)}`, flexShrink: 0 },
    framedIconImage: { width: `calc(${framedH} * 0.66)`, height: "auto", aspectRatio: "1", flexShrink: 0, display: "block" },
    framedEntryLabel: { flex: 1, fontSize: `calc(${framedH} * 0.32)`, letterSpacing: "0.16em", whiteSpace: "nowrap" },
    framedEntryCount: { fontSize: `calc(${framedH} * 0.18)`, letterSpacing: 1, color: t.inkSoft, whiteSpace: "nowrap", flexShrink: 0 },
    framedEntryCountHover: { fontSize: `calc(${framedH} * 0.18)`, letterSpacing: 1, whiteSpace: "nowrap", flexShrink: 0 },
    framedLeft: { left: safe.left("clamp(24px, 5vw, 110px)") },
    // 主按钮比例贴近设计稿（「继续」铭板 322 × 98）：更高更短、宽高比 3.8，四个字也落在两组菱形花饰之间；字号按高度算
    framedContinue: { height: framedBtnH, width: `calc(${framedBtnH} * 3.8)`, fontSize: `calc(${framedBtnH} * 0.3)`, letterSpacing: "0.3em", textIndent: "0.3em", filter: `drop-shadow(0 0 14px ${hl(0.5)})` },
    // 位图圆钮（ADR-072 补充）：钮径随屏宽，符号占钮径一半
    roundSysDisc: { display: "flex", alignItems: "center", justifyContent: "center", width: "clamp(44px, 4.4vw, 64px)", height: "clamp(44px, 4.4vw, 64px)", backgroundSize: "100% 100%", filter: `drop-shadow(0 2px 4px ${alpha("#000000", 0.5)})` },
    roundSysIcon: { width: "50%", height: "50%", display: "block" },
    framedSysBtn: { gap: 6, padding: "6px 10px", fontSize: 14, borderRadius: 10, background: alpha(t.surface, 0.55), border: `1px solid ${hl(0.3)}` },
    framedExploreDock: { position: "absolute", left: safe.left("clamp(24px, 5vw, 110px)"), bottom: safe.bottom("clamp(24px, 7.5vh, 80px)"), width: "min(620px, 46vw)" },
    framedExploreRow: { display: "flex", alignItems: "center", gap: 16, fontSize: "clamp(15px, 1.15vw, 22px)", letterSpacing: "0.16em", color: t.ink, ...overImage },
    framedExploreLabel: { flexShrink: 0 },
    framedExplorePct: { flexShrink: 0, color: t.hl, letterSpacing: 1, fontVariantNumeric: "tabular-nums" },
    framedBar: { position: "relative", flex: 1, height: 12, boxSizing: "border-box", border: "2px solid", borderImage: brass, background: alpha(t.surface, 0.75), boxShadow: `0 2px 3px ${alpha("#000000", 0.55)}` },
    framedBarFill: { position: "absolute", left: 1, top: 1, bottom: 1, minWidth: 0, background: `linear-gradient(90deg, ${hl(0.55)}, ${t.hl})` },
    framedMark: { ...fmark, background: t.surface, border: `2px solid ${t.hl}` },
    framedMarkOn: { ...fmark, background: t.hl, border: `2px solid ${t.surface}`, boxShadow: `0 0 6px ${hl(0.6)}` },
    framedExploreText: { display: "flex", flexWrap: "wrap", gap: "4px 18px", margin: "12px 0 0", fontSize: "clamp(13px, 0.95vw, 18px)", letterSpacing: 1, color: t.inkSoft, ...overImage },
    framedLegend: { display: "inline-flex", alignItems: "center", gap: 7 },
    framedLegendGem: { ...gem, width: 8, height: 8, boxSizing: "border-box", border: `1.5px solid ${t.hl}`, background: "transparent" },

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
  framedLeft: { left: safe.left("24px") },
  framedContinue: { height: 58, width: 230, fontSize: 18, letterSpacing: "0.25em", textIndent: "0.25em" },
  framedTitle: { fontSize: 34 },
  framedMeta: { marginTop: 6, gap: 8, fontSize: 12, letterSpacing: "0.12em" },
  framedRule: { flexBasis: 36 },
  framedNav: { marginTop: 12, gap: 8 },
  framedEntry: { width: "min(280px, 40vw)", height: 46 },
  framedEntryHover: { width: "min(280px, 40vw)", height: 46 },
  framedEntryRounded: { width: "min(280px, 40vw)", height: 46 },
  framedEntryRoundedHover: { width: "min(280px, 40vw)", height: 46 },
  framedEntryBody: { width: "calc(min(280px, 40vw) - 76px)", gap: 10 },
  framedIcon: { padding: 2, outlineOffset: 1 },
  framedIconImage: { width: 34 },
  framedEntryLabel: { fontSize: 16, letterSpacing: "0.16em" },
  framedEntryCount: { fontSize: 12 },
  framedEntryCountHover: { fontSize: 12 },
  framedSysBtn: { fontSize: 12, padding: "4px 8px" },
  roundSysDisc: { width: 38, height: 38 },
  framedExploreDock: { left: safe.left("24px"), bottom: safe.bottom("14px"), width: "min(340px, 46vw)" },
  framedExploreRow: { gap: 10, fontSize: 12, letterSpacing: "0.1em" },
  framedBar: { height: 8 },
  framedExploreText: { marginTop: 6, fontSize: 11, gap: "2px 12px" },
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

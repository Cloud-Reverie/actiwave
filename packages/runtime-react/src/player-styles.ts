/**
 * 播放器样式（ADR-053 T5）：内容层由主题配色生成，系统层固定。
 * - makePlayerStyles(tokens)：标题、选角、对白、选项、菜单、结束画面。
 * - SYSTEM_STYLES：横屏提示、加载失败横幅、平台署名底托，任何主题下都是经典深色。
 * 紧凑模式（手机横屏）的覆盖见 layout.ts compactOverrides，只改尺寸不改颜色。
 */
import { alpha, type PlayerTokens } from "@actiwave/theme";
import { safe } from "./layout";

export type Styles = Record<string, React.CSSProperties>;

export function makePlayerStyles(t: PlayerTokens): Styles {
  /** 半透明面板：浅色主题按 surfaceBoost 加厚 */
  const veil = (a: number) => alpha(t.surface, Math.min(1, a + t.surfaceBoost));
  const glass = (a: number) => alpha(t.glass, a);
  const hl = (a: number) => alpha(t.hl, a);
  const overImage = t.halo === "none" ? {} : { textShadow: t.halo };
  const choiceBtnBase: React.CSSProperties = {
    display: "flex",
    alignItems: "flex-start",
    gap: "clamp(8px, .4vw, 14px)",
    padding: "clamp(11px, .65vw, 22px) clamp(13px, .75vw, 26px)",
    fontSize: "clamp(14.5px, .8vw, 30px)",
    textAlign: "left",
    lineHeight: 1.55,
    borderRadius: "clamp(9px, .45vw, 16px)",
    cursor: "pointer",
    letterSpacing: 0.5,
    transition: "background .15s",
    fontFamily: "inherit",
  };

  return {
    root: { position: "fixed", inset: 0, background: t.bg, color: t.ink, fontFamily: t.font, userSelect: "none", zIndex: 1000 },
    layer: { position: "absolute", inset: 0, display: "flex", flexDirection: "column", overflow: "hidden" },
    clickable: { cursor: "pointer" },

    // 标题画面
    titleLayer: { alignItems: "center", justifyContent: "center", padding: `${safe.top("0px")} ${safe.right("0px")} ${safe.bottom("0px")} ${safe.left("0px")}`, background: t.titleBg },
    cover: { position: "absolute", inset: 0, width: "100%", height: "100%", objectFit: "cover", opacity: 0.55, filter: "saturate(0.9)" },
    coverFallback: { position: "absolute", inset: 0, background: t.coverGlow },
    titlePanel: { position: "relative", textAlign: "center", padding: "32px 40px", background: veil(0.55), borderRadius: 16, backdropFilter: "blur(6px)", maxWidth: "80vw" },
    gameTitle: { margin: "0 0 12px", fontSize: 40, letterSpacing: 6 },
    synopsis: { margin: "0 0 24px", color: t.inkSoft, maxWidth: 460, lineHeight: 1.8 },
    menu: { display: "flex", flexDirection: "column", gap: 12, alignItems: "center" },
    menuBtn: { minWidth: 220, padding: "12px 24px", fontSize: 16, letterSpacing: 4, color: t.ink, background: glass(0.08), border: `1px solid ${glass(0.25)}`, borderRadius: 10, cursor: "pointer", fontFamily: "inherit" },
    primaryBtn: { background: `linear-gradient(90deg,${hl(0.25)},${hl(0.08)})`, borderColor: t.hl },

    // 游戏画面
    bg: { position: "absolute", inset: 0, width: "100%", height: "100%", objectFit: "cover" },
    videoStage: { position: "absolute", inset: 0 },
    blackCover: { position: "absolute", inset: 0, background: "#000", zIndex: 4, pointerEvents: "none" },
    // 透明底：首帧出来前露出下面的背景图；A/B 槽翻转靠 opacity 过渡交叉淡化
    bgVideo: { position: "absolute", inset: 0, width: "100%", height: "100%", objectFit: "cover", transition: "opacity 400ms ease" },
    bgFallback: { position: "absolute", inset: 0, background: t.stageBg },
    sprites: { position: "absolute", inset: "0 0 22vh", display: "flex", alignItems: "flex-end", justifyContent: "center", gap: "4vw", pointerEvents: "none" },
    sprite: { height: "68%", maxWidth: "34%", objectFit: "contain", filter: "drop-shadow(0 8px 24px rgba(0,0,0,.6))" },
    spritePlaceholder: { padding: "12px 20px", background: veil(0.6), color: t.ink, borderRadius: 12, fontSize: 18 },
    hud: { position: "absolute", top: safe.top("12px"), left: safe.left("16px"), right: safe.right("16px"), display: "flex", justifyContent: "space-between", alignItems: "center", zIndex: 5 },
    hint: { fontSize: 13, color: t.inkMute, letterSpacing: 2, ...overImage },
    iconBtn: { marginLeft: 8, width: 34, height: 34, borderRadius: 8, border: `1px solid ${glass(0.25)}`, background: veil(0.5), color: t.ink, cursor: "pointer", fontSize: 14 },
    iconBtnActive: { borderColor: t.hl, color: t.hl, background: hl(0.15) },
    brand: { position: "absolute", bottom: safe.bottom("8px"), left: 0, right: 0, textAlign: "center", fontSize: 11, color: t.inkFaint, letterSpacing: 2, zIndex: 5, ...overImage },

    // z 层序：视频槽 z=2/1，文本框与底部水印必须压在视频上（否则拍级视频盖住字幕），低于 HUD(5)/选择卡(6)
    textbox: { position: "absolute", left: "50%", transform: "translateX(-50%)", bottom: safe.bottom("4vh"), width: "min(860px,90vw)", padding: "18px 26px", background: veil(0.78), border: `1px solid ${glass(0.14)}`, borderRadius: 14, backdropFilter: "blur(4px)", lineHeight: 1.9, zIndex: 5 },
    narration: { margin: "0 0 8px", color: t.inkSoft },
    dialogueLine: { margin: "2px 0" },
    speaker: { color: t.hl, marginRight: 10, fontWeight: 600 },

    choiceOverlay: { position: "absolute", right: safe.right("clamp(24px, 1.5vw, 64px)"), bottom: safe.bottom("12vh"), width: "clamp(430px, 22vw, 860px)", maxWidth: "86vw", zIndex: 6 },
    choiceCard: { padding: "clamp(14px, 1vw, 30px)", background: veil(0.88), border: `1px solid ${glass(0.18)}`, borderRadius: "clamp(14px, .8vw, 24px)", backdropFilter: "blur(10px)", boxShadow: `0 12px 40px ${t.shadow}`, display: "flex", flexDirection: "column", gap: "clamp(12px, .7vw, 22px)" },
    choiceNarration: { margin: 0, padding: "0 4px", fontSize: "clamp(14.5px, .8vw, 30px)", lineHeight: 1.7, color: t.inkSoft, letterSpacing: 0.5 },
    choiceBox: { display: "flex", flexDirection: "column", gap: "clamp(8px, .45vw, 14px)" },
    choiceBtn: { ...choiceBtnBase, color: t.ink, background: glass(0.06), border: `1px solid ${glass(0.14)}` },
    choiceBtnHover: { ...choiceBtnBase, color: t.inkStrong, background: hl(0.14), border: `1px solid ${t.hl}` },
    choiceBullet: { color: t.hl, flexShrink: 0 },

    // 选角画面
    selectLayer: { alignItems: "center", justifyContent: "center", gap: 28, background: t.selectBg },
    selectPrompt: { margin: 0, fontSize: 24, letterSpacing: 6 },
    candidates: { display: "flex", gap: 24, flexWrap: "wrap", justifyContent: "center", padding: "0 24px" },
    candidate: { width: 220, padding: 16, display: "flex", flexDirection: "column", alignItems: "center", gap: 10, background: glass(0.06), border: `1px solid ${glass(0.2)}`, borderRadius: 14, cursor: "pointer", color: t.ink, fontFamily: "inherit" },
    candidatePortrait: { width: 150, height: 200, borderRadius: 10, overflow: "hidden", background: glass(0.06), display: "flex", alignItems: "center", justifyContent: "center" },
    candidateImg: { width: "100%", height: "100%", objectFit: "cover" },
    candidatePlaceholder: { fontSize: 44, color: t.inkMute },
    candidateName: { fontSize: 19, letterSpacing: 3 },
    candidateIntro: { fontSize: 13, color: t.inkMute, lineHeight: 1.6, textAlign: "center" },

    // 结束画面
    endLayer: { alignItems: "center", justifyContent: "center", gap: 20, background: t.endBg },
    endLabel: { margin: 0, color: t.inkMute, letterSpacing: 8 },
    endTitle: { margin: 0, fontSize: 44, letterSpacing: 8 },
  };
}

const SYSTEM_INK = "#e8ecf1";

/** 系统层：不随主题（规格 §2） */
export const SYSTEM_STYLES: Styles = {
  rotate: { position: "fixed", inset: 0, zIndex: 1000, background: "#070d16", color: SYSTEM_INK, fontFamily: '"PingFang SC","Noto Sans SC","Microsoft YaHei",system-ui,sans-serif', userSelect: "none", display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center", gap: 10, textAlign: "center", padding: 24 },
  rotateIcon: { fontSize: 56, color: "#7dd3fc", transform: "rotate(90deg)" },
  rotateText: { margin: 0, fontSize: 18, letterSpacing: 4 },
  rotateHint: { margin: 0, fontSize: 13, color: "rgba(232,236,241,.55)", letterSpacing: 2 },
  banner: { position: "absolute", top: safe.top("64px"), left: "50%", transform: "translateX(-50%)", padding: "10px 18px", background: "rgba(120,60,60,.9)", color: SYSTEM_INK, borderRadius: 10, cursor: "pointer", zIndex: 20, fontFamily: '"PingFang SC","Noto Sans SC","Microsoft YaHei",system-ui,sans-serif' },
  /** 平台署名：位置固定；浅色主题下垫一层深色底托，保证深色版 Logo 可读 */
  branding: { position: "absolute", left: safe.left("clamp(18px,2.5vw,44px)"), bottom: safe.bottom("16px"), zIndex: 30, opacity: 0.85 },
  brandingPlate: { padding: "6px 12px", borderRadius: 999, background: "rgba(7,13,22,.72)", backdropFilter: "blur(6px)" },
};

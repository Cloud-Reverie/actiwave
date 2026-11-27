/** 选择卡 */
import { safe } from "../layout";
import type { Styles, StyleKit } from "./kit";
import { captionHalo } from "./subtitle";

export function choicesStyles({ t, veil, glass, hl }: StyleKit): Styles {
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
    choiceOverlay: { position: "absolute", right: safe.right("clamp(24px, 1.5vw, 64px)"), bottom: safe.bottom("12vh"), width: "clamp(430px, 22vw, 860px)", maxWidth: "86vw", zIndex: 6 },
    choiceCard: { padding: "clamp(14px, 1vw, 30px)", background: veil(0.88), border: `1px solid ${glass(0.18)}`, borderRadius: "clamp(14px, .8vw, 24px)", backdropFilter: "blur(10px)", boxShadow: `0 12px 40px ${t.shadow}`, display: "flex", flexDirection: "column", gap: "clamp(12px, .7vw, 22px)" },
    choiceNarration: { margin: 0, padding: "0 4px", fontSize: "clamp(14.5px, .8vw, 30px)", lineHeight: 1.7, color: t.inkSoft, letterSpacing: 0.5 },
    choiceBox: { display: "flex", flexDirection: "column", gap: "clamp(8px, .45vw, 14px)" },
    choiceBtn: { ...choiceBtnBase, color: t.ink, background: glass(0.06), border: `1px solid ${glass(0.14)}` },
    choiceBtnHover: { ...choiceBtnBase, color: t.inkStrong, background: hl(0.14), border: `1px solid ${t.hl}` },
    choiceBullet: { color: t.hl, flexShrink: 0 },
    /** 条件未满足的选项(ADR-057):置灰不可点,下方一行提示 */
    choiceBtnLocked: { ...choiceBtnBase, color: t.inkFaint, background: glass(0.03), border: `1px dashed ${glass(0.14)}`, cursor: "not-allowed", flexWrap: "wrap" },
    choiceHint: { flexBasis: "100%", fontSize: "0.82em", color: t.inkMute, paddingLeft: "1.4em" },

    // 形状按钮（player.button 不是 rounded）在整卡里的尺寸
    cardPlate: { width: "100%", minHeight: "clamp(46px, 2.6vw, 80px)", padding: "8px 44px", fontSize: "clamp(14.5px, .8vw, 30px)", lineHeight: 1.45, letterSpacing: 1 },

    // row / grid：独立的形状按钮 + 字幕式提问
    rowOverlay: { position: "absolute", left: 0, right: 0, bottom: safe.bottom("4vh"), display: "flex", flexDirection: "column", alignItems: "center", gap: "clamp(18px, 2.2vh, 40px)", zIndex: 6 },
    rowBox: { display: "flex", justifyContent: "center", gap: "clamp(14px, 1.6vw, 40px)", width: "min(1480px, 94vw)" },
    rowPlate: { flex: "0 1 clamp(220px, 23vw, 420px)", minWidth: 0, minHeight: "clamp(52px, 3.2vw, 88px)", padding: "6px clamp(40px, 2.6vw, 60px)", fontSize: "clamp(16px, 1.1vw, 32px)", lineHeight: 1.35, letterSpacing: "0.1em" },
    gridOverlay: { position: "absolute", left: 0, right: 0, bottom: safe.bottom("8vh"), display: "flex", flexDirection: "column", alignItems: "center", gap: "clamp(16px, 2vh, 36px)", zIndex: 6 },
    gridBox: { display: "grid", gridTemplateColumns: "repeat(2, minmax(0, 1fr))", gap: "clamp(12px, 1.2vw, 28px) clamp(16px, 1.6vw, 36px)", width: "min(900px, 88vw)" },
    gridPlate: { minHeight: "clamp(52px, 3.2vw, 88px)", padding: "6px clamp(40px, 2.6vw, 60px)", fontSize: "clamp(16px, 1.05vw, 30px)", lineHeight: 1.35, letterSpacing: "0.08em" },
    plateQuestion: { margin: 0, maxWidth: "min(1080px, 90vw)", textAlign: "center", fontSize: "clamp(22px, 1.9vw, 44px)", lineHeight: 1.5, letterSpacing: "0.1em", color: t.captionInk, textShadow: captionHalo(t.captionEdge), pointerEvents: "none" },
    plateHint: { fontSize: "0.78em", letterSpacing: 0, opacity: 0.9 },
  };
}

/** 紧凑模式（手机横屏）覆盖：只改尺寸不改颜色 */
export const choicesCompact: Styles = {
  choiceOverlay: { right: safe.right("12px"), bottom: safe.bottom("10px"), width: "min(400px, 52vw)", maxHeight: "80%", overflowY: "auto" },
  choiceCard: { padding: 10, gap: 8, borderRadius: 12 },
  choiceNarration: { fontSize: 13, lineHeight: 1.5 },
  choiceBox: { gap: 6 },
  choiceBtn: { minHeight: 40, padding: "8px 12px", fontSize: 14, lineHeight: 1.45, borderRadius: 9 },
  choiceBtnHover: { minHeight: 40, padding: "8px 12px", fontSize: 14, lineHeight: 1.45, borderRadius: 9 },
  choiceBtnLocked: { minHeight: 40, padding: "8px 12px", fontSize: 14, lineHeight: 1.45, borderRadius: 9 },
  cardPlate: { minHeight: 42, padding: "6px 30px", fontSize: 14 },
  // row 折成两行：每行两个；grid 收窄间距
  rowOverlay: { bottom: safe.bottom("8px"), gap: 8 },
  rowBox: { flexWrap: "wrap", gap: "8px 12px", width: "min(720px, 90vw)" },
  rowPlate: { flex: "0 1 calc(50% - 6px)", minHeight: 44, padding: "4px 30px", fontSize: 15, letterSpacing: "0.04em" },
  gridOverlay: { bottom: safe.bottom("8px"), gap: 8 },
  gridBox: { gap: "8px 12px", width: "min(720px, 90vw)" },
  gridPlate: { minHeight: 44, padding: "4px 30px", fontSize: 15, letterSpacing: "0.04em" },
  plateQuestion: { fontSize: 16, lineHeight: 1.4, display: "-webkit-box", WebkitLineClamp: 2, WebkitBoxOrient: "vertical", overflow: "hidden" },
};

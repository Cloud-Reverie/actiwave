/** 选择卡 */
import { safe } from "../layout";
import type { Styles, StyleKit } from "./kit";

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
};

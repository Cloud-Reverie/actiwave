/** 对白与旁白 */
import { safe } from "../layout";
import { captionHalo, type Styles, type StyleKit } from "./kit";

export { captionHalo };

export function subtitleStyles({ t, veil, glass }: StyleKit): Styles {
  // 贴底字幕的底：不低于配色推导的压底不透明度（ADR-067），最亮的画面上字也有 4.5:1
  const stripAlpha = Math.max(0.82, t.overlayAlpha);
  return {
    // z 层序：视频槽 z=2/1，文本框与底部水印必须压在视频上（否则拍级视频盖住字幕），低于 HUD(5)/选择卡(6)
    textbox: { position: "absolute", left: "50%", transform: "translateX(-50%)", bottom: safe.bottom("4vh"), width: "min(860px,90vw)", padding: "18px 26px", background: veil(0.78), border: `1px solid ${glass(0.14)}`, borderRadius: 14, backdropFilter: "blur(4px)", lineHeight: 1.9, zIndex: 5 },
    narration: { margin: "0 0 8px", color: t.inkSoft },
    dialogueLine: { margin: "2px 0" },
    speaker: { color: t.hl, marginRight: 10, fontWeight: 600 },

    // caption：无框大字，居中压在画面上
    captionBox: { position: "absolute", left: "50%", transform: "translateX(-50%)", bottom: safe.bottom("5vh"), width: "min(1080px, 90vw)", textAlign: "center", color: t.captionInk, textShadow: captionHalo(t.captionEdge), lineHeight: 1.6, letterSpacing: "0.08em", zIndex: 5, pointerEvents: "none" },
    captionNarration: { margin: "0 0 6px", fontSize: "clamp(17px, 1.3vw, 32px)", opacity: 0.92 },
    captionDialogueLine: { margin: "2px 0", fontSize: "clamp(22px, 1.9vw, 44px)" },
    captionSpeaker: { color: t.hl, marginRight: "0.4em" },

    // strip：贴底通栏横条。上沿的淡入是单独一段（stripFade），文字只落在不透明度够的底上（stripBody）：
    // 淡入若按整条高度的百分比算，行数一多最上面一行就落进淡的那段，亮画面上读不清（P-120）
    stripBox: { position: "absolute", left: 0, right: 0, bottom: 0, display: "flex", flexDirection: "column", zIndex: 5 },
    stripFade: { flex: "none", height: 28, background: `linear-gradient(180deg, transparent, ${veil(stripAlpha)})`, pointerEvents: "none" },
    stripBody: { minHeight: 0, padding: `2px 6vw ${safe.bottom("20px")}`, background: `linear-gradient(180deg, ${veil(stripAlpha)}, ${veil(Math.max(0.9, stripAlpha))})` },
    stripInner: { maxWidth: 1080, margin: "0 auto", lineHeight: 1.8, fontSize: "clamp(16px, 1.05vw, 30px)" },
    stripNarration: { margin: "0 0 6px", color: t.inkSoft },
    stripDialogueLine: { margin: "2px 0" },
    stripSpeaker: { color: t.hl, marginRight: 10, fontWeight: 600 },
  };
}

/** 紧凑模式（手机横屏）覆盖：只改尺寸不改颜色 */
export const subtitleCompact: Styles = {
  textbox: { width: "min(860px, 82vw)", bottom: safe.bottom("8px"), padding: "8px 16px", lineHeight: 1.6, fontSize: 14, maxHeight: "38%", overflowY: "auto", borderRadius: 10 },
  narration: { marginBottom: 4 },
  speaker: { marginRight: 6 },
  // caption：缩字号、限两行（中间截断由行数控制）
  captionBox: { bottom: safe.bottom("10px"), width: "86vw", lineHeight: 1.45 },
  captionNarration: { fontSize: 14, marginBottom: 2, display: "-webkit-box", WebkitLineClamp: 2, WebkitBoxOrient: "vertical", overflow: "hidden" },
  captionDialogueLine: { fontSize: 17, display: "-webkit-box", WebkitLineClamp: 2, WebkitBoxOrient: "vertical", overflow: "hidden" },
  stripBox: { maxHeight: "40%" },
  stripFade: { height: 14 },
  stripBody: { padding: `0 5vw ${safe.bottom("8px")}`, overflowY: "auto" },
  stripInner: { fontSize: 14, lineHeight: 1.55 },
  stripNarration: { marginBottom: 2 },
};

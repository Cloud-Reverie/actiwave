/** 对白与旁白 */
import { safe } from "../layout";
import { alpha } from "@actiwave/theme";
import type { Styles, StyleKit } from "./kit";

/** 无框字幕的描边：四周贴字的实边 + 向下的柔光，压在任何画面上都有轮廓（ADR-061：caption 必须带描边或光晕） */
export const captionHalo = (edge: string) => `0 0 2px ${edge}, 0 0 2px ${edge}, 0 0 3px ${edge}, 0 2px 10px ${alpha(edge, 0.9)}`;

export function subtitleStyles({ t, veil, glass }: StyleKit): Styles {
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

    // strip：贴底通栏横条
    stripBox: { position: "absolute", left: 0, right: 0, bottom: 0, padding: `28px 6vw ${safe.bottom("20px")}`, background: `linear-gradient(180deg, transparent, ${veil(0.82)} 38%, ${veil(0.9)})`, zIndex: 5 },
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
  stripBox: { padding: `14px 5vw ${safe.bottom("8px")}`, maxHeight: "40%", overflowY: "auto" },
  stripInner: { fontSize: 14, lineHeight: 1.55 },
  stripNarration: { marginBottom: 2 },
};

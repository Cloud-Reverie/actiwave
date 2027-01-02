/** 对白与旁白：三种版式都没有底，字直接压在画面上，靠描边与柔光看清（ADR-103） */
import { alpha } from "@actiwave/theme";
import { safe } from "../layout";
import { captionHalo, type Styles, type StyleKit } from "./kit";

export { captionHalo };

/**
 * 字幕的描边：八个方向各一道实边，再加一圈柔光。没有底板，最亮、最花的画面上全靠它。
 * 边宽随字号走（约 1/18 字高），小字也不细于 1px。用 text-shadow 不用 -webkit-text-stroke：后者骑在笔画上，会把小字吃细
 */
export function subtitleOutline(edge: string): string {
  const w = "max(1px, 0.055em)";
  const n = `calc(-1 * ${w})`;
  const ring = [[w, "0"], [n, "0"], ["0", w], ["0", n], [w, w], [w, n], [n, w], [n, n]].map(([x, y]) => `${x} ${y} 0 ${edge}`);
  return [...ring, `0 0 0.3em ${alpha(edge, 0.9)}`, `0 0.1em 0.7em ${alpha(edge, 0.75)}`].join(", ");
}

export function subtitleStyles({ t }: StyleKit): Styles {
  const onFootage: React.CSSProperties = { color: t.captionInk, textShadow: subtitleOutline(t.captionEdge) };
  return {
    // z 层序：视频槽 z=2/1，字幕与底部水印必须压在视频上（否则拍级视频盖住字幕），低于 HUD(5)/选择卡(6)
    // box：底部居中，正文字号
    textbox: { position: "absolute", left: "50%", transform: "translateX(-50%)", bottom: safe.bottom("4vh"), width: "min(860px,90vw)", boxSizing: "border-box", padding: "18px 26px", textAlign: "center", fontSize: "clamp(18px, 1.35vw, 34px)", lineHeight: 1.7, zIndex: 5, ...onFootage },
    narration: { margin: "0 0 8px" },
    dialogueLine: { margin: "2px 0" },
    speaker: { color: t.hl, marginRight: 10 },

    // caption：大字居中，字距拉开，像电影字幕
    captionBox: { position: "absolute", left: "50%", transform: "translateX(-50%)", bottom: safe.bottom("5vh"), width: "min(1080px, 90vw)", textAlign: "center", lineHeight: 1.6, letterSpacing: "0.08em", zIndex: 5, pointerEvents: "none", ...onFootage },
    captionNarration: { margin: "0 0 6px", fontSize: "clamp(17px, 1.3vw, 32px)" },
    captionDialogueLine: { margin: "2px 0", fontSize: "clamp(22px, 1.9vw, 44px)" },
    captionSpeaker: { color: t.hl, marginRight: "0.4em" },

    // strip：贴底、左对齐
    stripBox: { position: "absolute", left: 0, right: 0, bottom: 0, boxSizing: "border-box", padding: `8px ${safe.right("6vw")} ${safe.bottom("20px")} ${safe.left("6vw")}`, zIndex: 5, ...onFootage },
    stripInner: { maxWidth: 1080, margin: "0 auto", lineHeight: 1.7, fontSize: "clamp(18px, 1.25vw, 34px)" },
    stripNarration: { margin: "0 0 6px" },
    stripDialogueLine: { margin: "2px 0" },
    stripSpeaker: { color: t.hl, marginRight: 10 },
  };
}

/** 紧凑模式（手机横屏）覆盖：只改尺寸不改颜色 */
export const subtitleCompact: Styles = {
  textbox: { width: "min(860px, 82vw)", bottom: safe.bottom("8px"), padding: "8px 16px", lineHeight: 1.5, fontSize: 16, maxHeight: "40%", overflowY: "auto" },
  narration: { marginBottom: 4 },
  speaker: { marginRight: 6 },
  // caption：缩字号、限两行（中间截断由行数控制）
  captionBox: { bottom: safe.bottom("10px"), width: "86vw", lineHeight: 1.45 },
  captionNarration: { fontSize: 14, marginBottom: 2, display: "-webkit-box", WebkitLineClamp: 2, WebkitBoxOrient: "vertical", overflow: "hidden" },
  captionDialogueLine: { fontSize: 17, display: "-webkit-box", WebkitLineClamp: 2, WebkitBoxOrient: "vertical", overflow: "hidden" },
  stripBox: { maxHeight: "40%", overflowY: "auto", padding: `8px ${safe.right("5vw")} ${safe.bottom("8px")} ${safe.left("5vw")}` },
  stripInner: { fontSize: 16, lineHeight: 1.5 },
  stripNarration: { marginBottom: 2 },
};

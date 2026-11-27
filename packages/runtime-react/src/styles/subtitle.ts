/** 对白与旁白 */
import { safe } from "../layout";
import type { Styles, StyleKit } from "./kit";

export function subtitleStyles({ t, veil, glass }: StyleKit): Styles {
  return {
    // z 层序：视频槽 z=2/1，文本框与底部水印必须压在视频上（否则拍级视频盖住字幕），低于 HUD(5)/选择卡(6)
    textbox: { position: "absolute", left: "50%", transform: "translateX(-50%)", bottom: safe.bottom("4vh"), width: "min(860px,90vw)", padding: "18px 26px", background: veil(0.78), border: `1px solid ${glass(0.14)}`, borderRadius: 14, backdropFilter: "blur(4px)", lineHeight: 1.9, zIndex: 5 },
    narration: { margin: "0 0 8px", color: t.inkSoft },
    dialogueLine: { margin: "2px 0" },
    speaker: { color: t.hl, marginRight: 10, fontWeight: 600 },
  };
}

/** 紧凑模式（手机横屏）覆盖：只改尺寸不改颜色 */
export const subtitleCompact: Styles = {
  textbox: { width: "min(860px, 82vw)", bottom: safe.bottom("8px"), padding: "8px 16px", lineHeight: 1.6, fontSize: 14, maxHeight: "38%", overflowY: "auto", borderRadius: 10 },
  narration: { marginBottom: 4 },
  speaker: { marginRight: 6 },
};

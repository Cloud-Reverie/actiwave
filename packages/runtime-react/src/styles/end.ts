/** 结束画面 */
import type { Styles, StyleKit } from "./kit";

export function endStyles({ t }: StyleKit): Styles {
  return {
    endLayer: { alignItems: "center", justifyContent: "center", gap: 20, background: t.endBg },
    endLabel: { margin: 0, color: t.inkMute, letterSpacing: 8 },
    endTitle: { margin: 0, fontSize: 44, letterSpacing: 8 },
  };
}

/** 紧凑模式（手机横屏）覆盖：只改尺寸不改颜色 */
export const endCompact: Styles = {
  endLayer: { gap: 12 },
  endTitle: { fontSize: 30, letterSpacing: 5 },
};

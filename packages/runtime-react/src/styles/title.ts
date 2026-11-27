/** 标题画面 */
import { clampLines, safe } from "../layout";
import type { Styles, StyleKit } from "./kit";

export function titleStyles({ t, veil }: StyleKit): Styles {
  return {
    titleLayer: { alignItems: "center", justifyContent: "center", padding: `${safe.top("0px")} ${safe.right("0px")} ${safe.bottom("0px")} ${safe.left("0px")}`, background: t.titleBg },
    cover: { position: "absolute", inset: 0, width: "100%", height: "100%", objectFit: "cover", opacity: 0.55, filter: "saturate(0.9)" },
    coverFallback: { position: "absolute", inset: 0, background: t.coverGlow },
    titlePanel: { position: "relative", textAlign: "center", padding: "32px 40px", background: veil(0.55), borderRadius: 16, backdropFilter: "blur(6px)", maxWidth: "80vw" },
    gameTitle: { margin: "0 0 12px", fontSize: 40, letterSpacing: 6 },
    synopsis: { margin: "0 0 24px", color: t.inkSoft, maxWidth: 460, lineHeight: 1.8 },
  };
}

/** 紧凑模式（手机横屏）覆盖：只改尺寸不改颜色 */
export const titleCompact: Styles = {
  titlePanel: { padding: "14px 22px", maxWidth: "min(560px, 86vw)", maxHeight: "86%", overflowY: "auto", borderRadius: 12 },
  gameTitle: { fontSize: 26, letterSpacing: 4, marginBottom: 6 },
  synopsis: { fontSize: 13, lineHeight: 1.6, marginBottom: 12, ...clampLines(3) },
};

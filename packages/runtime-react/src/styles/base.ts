/** 根容器与图层（所有页面共用） */
import type { Styles, StyleKit } from "./kit";

export function baseStyles({ t }: StyleKit): Styles {
  return {
    root: { position: "fixed", inset: 0, background: t.bg, color: t.ink, fontFamily: t.font, userSelect: "none", zIndex: 1000 },
    layer: { position: "absolute", inset: 0, display: "flex", flexDirection: "column", overflow: "hidden" },
    clickable: { cursor: "pointer" },
  };
}

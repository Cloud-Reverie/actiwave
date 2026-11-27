/** 菜单按钮（标题画面、结束画面共用） */
import type { Styles, StyleKit } from "./kit";

export function menuStyles({ t, glass, hl }: StyleKit): Styles {
  return {
    menu: { display: "flex", flexDirection: "column", gap: 12, alignItems: "center" },
    menuBtn: { minWidth: 220, padding: "12px 24px", fontSize: 16, letterSpacing: 4, color: t.ink, background: glass(0.08), border: `1px solid ${glass(0.25)}`, borderRadius: 10, cursor: "pointer", fontFamily: "inherit" },
    primaryBtn: { background: `linear-gradient(90deg,${hl(0.25)},${hl(0.08)})`, borderColor: t.hl },
  };
}

/** 紧凑模式（手机横屏）覆盖：只改尺寸不改颜色 */
export const menuCompact: Styles = {
  menu: { flexDirection: "row", flexWrap: "wrap", justifyContent: "center", gap: 10 },
  menuBtn: { minWidth: 140, minHeight: 40, padding: "8px 18px", fontSize: 14, letterSpacing: 2 },
};

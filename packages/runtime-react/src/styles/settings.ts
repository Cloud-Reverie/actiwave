/** 设置页（A8） */
import { safePadding } from "../layout";
import type { Styles, StyleKit } from "./kit";

export function settingsStyles({ t, veil, glass, hl }: StyleKit): Styles {
  const toggle: React.CSSProperties = { minWidth: 72, minHeight: 36, padding: "6px 14px", fontSize: 14, fontFamily: "inherit", letterSpacing: 1, borderRadius: 8, cursor: "pointer", color: t.ink, background: glass(0.06), border: `1px solid ${glass(0.2)}` };
  // 纹样包小铭牌（ADR-072 补充）：底与框由位图画，按钮本身透明
  const chip: React.CSSProperties = { display: "inline-flex", alignItems: "center", justifyContent: "center", boxSizing: "border-box", padding: "0 20px", fontSize: 14, fontFamily: "inherit", letterSpacing: 1, cursor: "pointer", color: t.ink, background: "none", border: 0 };
  return {
    settingsOverlay: { position: "absolute", inset: 0, zIndex: 20, display: "flex", alignItems: "center", justifyContent: "center", boxSizing: "border-box", padding: safePadding, background: "rgba(0,0,0,.45)" },
    // 底板分三份交给 PlayerPanel（B1）：外层尺寸、glass 底板、内容区排版；glass 时三份合并即改版前的样子
    settingsPanel: { width: "min(560px, 90vw)", maxHeight: "88%", boxSizing: "border-box", fontFamily: t.font },
    settingsGlass: { background: veil(0.92), border: `1px solid ${glass(0.18)}`, borderRadius: 16, backdropFilter: "blur(10px)", boxShadow: `0 16px 48px ${t.shadow}`, color: t.ink },
    settingsBody: { overflowY: "auto", padding: "26px 30px" },
    confirmPanel: { width: "min(540px, 90vw)", maxHeight: "88%", boxSizing: "border-box", fontFamily: t.font, textAlign: "center" },
    confirmBody: { overflowY: "auto", padding: "30px 34px 26px" },
    confirmTitle: { margin: "0 0 10px", fontSize: 22, letterSpacing: 4 },
    confirmNote: { margin: 0, fontSize: 14, lineHeight: 1.7, color: t.inkSoft },
    confirmActions: { marginTop: 24, display: "flex", justifyContent: "center", gap: 16, flexWrap: "wrap" },
    confirmBtn: { minWidth: 150 },
    settingsTitle: { margin: "0 0 16px", fontSize: 22, letterSpacing: 6 },
    settingsRow: { display: "flex", alignItems: "center", gap: 14, minHeight: 44 },
    settingsLabel: { width: 96, flexShrink: 0, color: t.inkSoft, fontSize: 15, letterSpacing: 1 },
    settingsRange: { flex: 1, accentColor: t.hl, minHeight: 32 },
    settingsValue: { width: 48, textAlign: "right", fontVariantNumeric: "tabular-nums", color: t.inkSoft, fontSize: 14 },
    settingsToggle: toggle,
    settingsToggleOn: { ...toggle, color: t.inkStrong, background: hl(0.18), border: `1px solid ${t.hl}` },
    settingsChip: chip,
    settingsChipOn: { ...chip, color: t.inkStrong },
    settingsSub: { margin: "18px 0 8px", fontSize: 15, letterSpacing: 2, color: t.inkSoft, fontWeight: 600 },
    settingsKeys: { margin: 0, display: "flex", flexDirection: "column", gap: 6 },
    settingsKeyRow: { display: "flex", gap: 14, alignItems: "baseline" },
    settingsKey: { width: 96, flexShrink: 0, fontSize: 13, color: t.hl, fontFamily: "ui-monospace, monospace" },
    settingsKeyText: { margin: 0, fontSize: 13, color: t.inkSoft, lineHeight: 1.6 },
    settingsActions: { marginTop: 22, display: "flex", justifyContent: "center" },
  };
}

export const settingsCompact: Styles = {
  settingsPanel: { maxHeight: "94%" },
  settingsBody: { padding: "14px 18px" },
  confirmBody: { padding: "18px 22px 16px" },
  confirmTitle: { fontSize: 18, marginBottom: 6 },
  confirmActions: { marginTop: 14 },
  settingsTitle: { marginBottom: 8, fontSize: 18 },
  settingsRow: { minHeight: 40, gap: 10 },
  settingsLabel: { width: 72, fontSize: 13 },
  settingsSub: { margin: "10px 0 4px" },
  settingsActions: { marginTop: 12 },
};

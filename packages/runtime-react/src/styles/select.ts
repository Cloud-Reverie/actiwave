/** 选角画面 */
import { clampLines, safe } from "../layout";
import type { Styles, StyleKit } from "./kit";

export function selectStyles({ t, glass, hl }: StyleKit): Styles {
  return {
    selectLayer: { isolation: "isolate", alignItems: "center", justifyContent: "center", gap: 28, background: t.selectBg },
    selectPrompt: { margin: 0, fontSize: 24, letterSpacing: 6 },
    candidates: { display: "flex", gap: 24, flexWrap: "wrap", justifyContent: "center", padding: "0 24px" },
    // 人物卡走 PlayerPanel（B1）：外层尺寸、glass 底板、内容区排版三份，glass 时合并即改版前的样子
    candidate: { width: 220, cursor: "pointer", fontFamily: "inherit" },
    candidateGlass: { background: glass(0.06), border: `1px solid ${glass(0.2)}`, borderRadius: 14, color: t.ink },
    candidateBody: { padding: 16, display: "flex", flexDirection: "column", alignItems: "center", gap: 10 },
    candidatePortrait: { width: 150, height: 200, borderRadius: 10, overflow: "hidden", background: glass(0.06), display: "flex", alignItems: "center", justifyContent: "center" },
    candidateImg: { width: "100%", height: "100%", objectFit: "cover" },
    candidatePlaceholder: { fontSize: 44, color: t.inkMute },
    candidateName: { fontSize: 19, letterSpacing: 3 },
    candidateIntro: { fontSize: 13, color: t.inkMute, lineHeight: 1.6, textAlign: "center" },
    // 身份题卡(C6):选角后亮出主角,停住等「领取身份」
    identityLayer: { isolation: "isolate", alignItems: "center", justifyContent: "center", gap: 18, background: t.selectBg },
    identityHeading: { margin: 0, fontSize: 15, letterSpacing: 8, color: t.inkMute, fontWeight: 400 },
    identityPanel: { width: "min(400px, 86vw)", boxSizing: "border-box", fontFamily: t.font, color: t.ink },
    identityGlass: { background: glass(0.06), border: `1px solid ${glass(0.2)}`, borderRadius: 16, boxShadow: `0 16px 40px ${t.shadow}` },
    identityBody: { padding: "24px 28px 22px", display: "flex", flexDirection: "column", alignItems: "center", gap: 12, textAlign: "center" },
    identityPortrait: { width: 168, height: 224, borderRadius: 12, overflow: "hidden", background: glass(0.06), border: `1px solid ${hl(0.4)}` },
    identityImg: { width: "100%", height: "100%", objectFit: "cover", objectPosition: "top" },
    identityTitle: { fontSize: 13, letterSpacing: 4, color: t.hl },
    identityName: { fontSize: 24, letterSpacing: 8, color: t.inkStrong, fontWeight: 600 },
    identityPlate: { minWidth: 140, height: 42, padding: "0 32px", fontSize: 20, letterSpacing: 8 },
    identityIntro: { margin: 0, fontSize: 14, lineHeight: 1.7, color: t.inkSoft, maxWidth: 320 },
    identityActions: { marginTop: 6, display: "flex", justifyContent: "center" },
    // 形状按钮（如唐·宫阙的云头名牌）只取这里的尺寸与排版，须写明高度，否则会被压成细条（P-104）
    identityBtn: { minWidth: 180, height: 44, padding: "0 36px", fontSize: 16, letterSpacing: 2 },
  };
}

/** 紧凑模式（手机横屏）覆盖：只改尺寸不改颜色 */
export const selectCompact: Styles = {
  selectLayer: { justifyContent: "center", gap: 10, paddingTop: safe.top("44px"), paddingBottom: safe.bottom("8px") },
  selectPrompt: { fontSize: 15, letterSpacing: 2, lineHeight: 1.5, padding: "0 64px", textAlign: "center", ...clampLines(2) },
  candidates: { flexWrap: "nowrap", overflowX: "auto", justifyContent: "safe center", gap: 12, maxWidth: "100%", boxSizing: "border-box", padding: `4px ${safe.right("16px")} 4px ${safe.left("16px")}`, scrollSnapType: "x mandatory" },
  candidate: { width: 168, flexShrink: 0, scrollSnapAlign: "center" },
  candidateGlass: { borderRadius: 12 },
  candidateBody: { padding: 10, gap: 6 },
  candidatePortrait: { width: 96, height: 128 },
  candidateName: { fontSize: 16, letterSpacing: 2 },
  candidateIntro: { fontSize: 12, lineHeight: 1.5, ...clampLines(3) },
  identityLayer: { gap: 8, paddingTop: safe.top("8px"), paddingBottom: safe.bottom("8px") },
  identityHeading: { fontSize: 12, letterSpacing: 4 },
  identityBody: { padding: "12px 18px", gap: 6 },
  identityPortrait: { width: 72, height: 96 },
  identityName: { fontSize: 18, letterSpacing: 5 },
  identityPlate: { minWidth: 110, height: 32, padding: "0 22px", fontSize: 16, letterSpacing: 5 },
  identityIntro: { fontSize: 12, lineHeight: 1.5, ...clampLines(3) },
  identityActions: { marginTop: 2 },
  identityBtn: { minWidth: 150, height: 36, padding: "0 30px", fontSize: 14 },
};

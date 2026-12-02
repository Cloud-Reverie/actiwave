/** 结束画面 */
import { safe } from "../layout";
import type { Styles, StyleKit } from "./kit";

export function endStyles({ t, glass, hl, overImage }: StyleKit): Styles {
  const avatar: React.CSSProperties = { width: 56, height: 56, flexShrink: 0, borderRadius: "50%", boxSizing: "border-box", border: `1.5px solid ${hl(0.5)}`, background: glass(0.06) };
  // 收藏栏的一格：上面是结局章小样，下面是序号
  const coin: React.CSSProperties = { display: "flex", flexDirection: "column", alignItems: "center", gap: 1, fontSize: 12, lineHeight: 1.2 };
  return {
    endLayer: { isolation: "isolate", alignItems: "center", justifyContent: "center", gap: 20, background: t.endBg },
    endLabel: { margin: 0, color: t.inkMute, letterSpacing: 8 },
    endTitle: { margin: 0, fontSize: 44, letterSpacing: 8 },
    endHint: { margin: 0, maxWidth: "min(560px, 80vw)", fontSize: 15, lineHeight: 1.8, color: t.inkSoft, textAlign: "center" },
    endHintLabel: { display: "block", fontSize: 12, letterSpacing: 4, color: t.inkMute },

    // ---------- seal（A7） ----------
    sealLayer: { gap: 0, padding: `${safe.top("4vh")} 6vw ${safe.bottom("4vh")}`, overflow: "hidden" },
    sealMotif: { position: "absolute", inset: 0, width: "100%", height: "100%", opacity: 0.12, pointerEvents: "none" },
    sealMedal: { position: "relative", width: "clamp(80px, 7.5vw, 150px)", height: "clamp(80px, 7.5vw, 150px)" },
    sealLabel: { position: "relative", margin: "clamp(12px, 2vh, 28px) 0 0", fontSize: "clamp(13px, 1.1vw, 22px)", letterSpacing: "0.5em", textIndent: "0.5em", color: t.inkMute, ...overImage },
    sealTitle: { position: "relative", margin: "12px 0 0", fontSize: "clamp(40px, 5.6vw, 110px)", lineHeight: 1.1, letterSpacing: "0.14em", textIndent: "0.14em", fontWeight: 600, textAlign: "center", textShadow: `0 0 26px ${hl(0.35)}` },
    sealSummary: { position: "relative", margin: "18px 0 0", maxWidth: "min(680px, 80vw)", fontSize: "clamp(15px, 1.3vw, 26px)", lineHeight: 1.95, color: t.inkSoft, textAlign: "center" },
    sealHint: { position: "relative", margin: "clamp(14px, 2.2vh, 26px) 0 0", maxWidth: "min(620px, 80vw)", padding: "10px 22px", borderTop: `1px solid ${hl(0.32)}`, borderBottom: `1px solid ${hl(0.32)}`, fontSize: "clamp(14px, 1.15vw, 23px)", lineHeight: 1.8, color: t.inkSoft, textAlign: "center" },
    sealHintLabel: { display: "block", marginBottom: 2, fontSize: "0.8em", letterSpacing: "0.4em", textIndent: "0.4em", color: t.inkMute },
    sealActions: { position: "relative", marginTop: "clamp(24px, 6vh, 64px)", display: "flex", flexWrap: "wrap", justifyContent: "center", gap: 18 },
    sealBtn: { minWidth: "clamp(150px, 12vw, 240px)", minHeight: "clamp(46px, 3.6vw, 70px)", padding: "4px 44px", fontSize: "clamp(16px, 1.3vw, 26px)", letterSpacing: "0.3em", textIndent: "0.3em" },
    sealShelf: { position: "absolute", right: safe.right("clamp(20px, 3.8vw, 72px)"), top: "50%", transform: "translateY(-50%)", display: "flex", flexDirection: "column", alignItems: "center", gap: 12 },
    sealShelfTitle: { writingMode: "vertical-rl", fontSize: 13, letterSpacing: 6, color: t.inkMute, marginBottom: 4 },
    sealShelfList: { display: "flex", flexDirection: "column", alignItems: "center", gap: 8 },
    sealCoin: { ...coin, color: t.inkMute },
    sealCoinOn: { ...coin, color: t.inkSoft },
    // 本次达成：章外一圈强调色光晕，序号用强调色
    sealCoinNow: { ...coin, color: t.hl, filter: `drop-shadow(0 0 6px ${hl(0.75)})` },
    sealCoinMark: { display: "block", width: 46, height: 46, overflow: "visible" },
    sealCoinNo: { letterSpacing: 1 },

    // ---------- 聆听回响（ADR-063 C7）：浮层与关闭按钮沿用图鉴小卡 ----------
    echoPanel: { width: "min(560px, 90vw)", maxHeight: "86%", boxSizing: "border-box", display: "flex", flexDirection: "column", fontFamily: t.font, color: t.ink },
    echoBody: { position: "relative", display: "flex", flexDirection: "column", gap: 16, padding: "22px 26px 24px", minHeight: 0, overflowY: "auto" },
    echoHeading: { margin: 0, fontSize: 15, fontWeight: 400, letterSpacing: "0.6em", textIndent: "0.6em", color: t.inkMute, textAlign: "center" },
    echoLead: { margin: "-6px 0 0", fontSize: 15, letterSpacing: 2, color: t.hl, textAlign: "center" },
    echoList: { listStyle: "none", margin: 0, padding: 0, display: "flex", flexDirection: "column", gap: 18 },
    echoRow: { display: "flex", gap: 14, alignItems: "flex-start" },
    echoAvatar: { ...avatar, objectFit: "cover", objectPosition: "top" },
    echoInitial: { ...avatar, display: "flex", alignItems: "center", justifyContent: "center", fontSize: 22, color: t.inkSoft },
    echoMain: { display: "flex", flexDirection: "column", alignItems: "flex-start", gap: 6, minWidth: 0, flex: 1 },
    echoName: { fontSize: 13, letterSpacing: 3, color: t.hl },
    echoVoice: { position: "relative", display: "inline-flex", alignItems: "center", gap: 10, height: 32, padding: "0 14px", boxSizing: "border-box", overflow: "hidden", border: `1px solid ${hl(0.45)}`, borderRadius: 999, background: glass(0.06), color: t.ink, fontFamily: "inherit", fontSize: 13, cursor: "pointer" },
    echoVoiceOn: { border: `1px solid ${t.hl}` },
    echoVoiceFill: { position: "absolute", left: 0, top: 0, bottom: 0, background: hl(0.22), pointerEvents: "none", transition: "width .25s linear" },
    echoVoiceIcon: { position: "relative", display: "inline-flex", color: t.hl },
    echoVoiceTime: { position: "relative", fontVariantNumeric: "tabular-nums", color: t.inkSoft },
    echoText: { margin: 0, fontSize: 16, lineHeight: 1.8, color: t.inkStrong, overflowWrap: "anywhere" },
  };
}

/** 紧凑模式（手机横屏）覆盖：只改尺寸不改颜色 */
export const endCompact: Styles = {
  endLayer: { gap: 12 },
  endTitle: { fontSize: 30, letterSpacing: 5 },
  endHint: { fontSize: 12, lineHeight: 1.5, display: "-webkit-box", WebkitLineClamp: 2, WebkitBoxOrient: "vertical", overflow: "hidden" },
  endHintLabel: { display: "inline", marginRight: 6, letterSpacing: 2 },
  sealLayer: { gap: 0, justifyContent: "center", padding: `${safe.top("8px")} 56px ${safe.bottom("8px")}` },
  sealMedal: { width: 54, height: 54 },
  sealLabel: { marginTop: 4, fontSize: 11, letterSpacing: "0.3em" },
  sealTitle: { marginTop: 4, fontSize: 30 },
  sealSummary: { marginTop: 6, fontSize: 13, lineHeight: 1.6, display: "-webkit-box", WebkitLineClamp: 2, WebkitBoxOrient: "vertical", overflow: "hidden" },
  sealHint: { marginTop: 6, padding: "3px 12px", fontSize: 12, lineHeight: 1.5, display: "-webkit-box", WebkitLineClamp: 2, WebkitBoxOrient: "vertical", overflow: "hidden" },
  sealHintLabel: { display: "inline", marginRight: 6, marginBottom: 0, letterSpacing: "0.2em", textIndent: 0 },
  sealActions: { marginTop: 10, gap: 8 },
  sealBtn: { minWidth: 120, minHeight: 40, padding: "2px 30px", fontSize: 14, letterSpacing: "0.15em", textIndent: "0.15em" },
  sealShelf: { right: safe.right("10px"), gap: 6 },
  sealShelfTitle: { display: "none" },
  sealShelfList: { gap: 2 },
  sealCoinMark: { width: 30, height: 30 },
  sealCoinNo: { display: "none" },
  echoPanel: { width: "min(520px, 92vw)", maxHeight: "92%" },
  echoBody: { gap: 10, padding: "12px 18px 14px" },
  echoHeading: { fontSize: 13 },
  echoList: { gap: 10 },
  echoRow: { gap: 10 },
  echoAvatar: { width: 40, height: 40 },
  echoInitial: { width: 40, height: 40, fontSize: 16 },
  echoMain: { gap: 4 },
  echoName: { fontSize: 12 },
  echoVoice: { height: 28, fontSize: 12 },
  echoText: { fontSize: 13, lineHeight: 1.6 },
};

import { safe } from "../layout";
import type { Styles } from "./kit";
import { withLocaleTracking } from "./tracking";

const SYSTEM_INK = "#e8ecf1";

/** 系统层：不随主题（规格 §2） */
export const SYSTEM_STYLES: Styles = withLocaleTracking({
  rotate: { position: "fixed", inset: 0, zIndex: 1000, background: "#070d16", color: SYSTEM_INK, fontFamily: '"PingFang SC","Noto Sans SC","Microsoft YaHei",system-ui,sans-serif', userSelect: "none", display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center", gap: 10, textAlign: "center", padding: 24 },
  rotateIcon: { fontSize: 56, color: "#7dd3fc", transform: "rotate(90deg)" },
  rotateText: { margin: 0, fontSize: 18, letterSpacing: 4 },
  rotateHint: { margin: 0, fontSize: 13, color: "rgba(232,236,241,.55)", letterSpacing: 2 },
  rotateGallery: { marginTop: 18, padding: "10px 20px", minHeight: 44, borderRadius: 999, border: "1px solid #7dd3fc", background: "rgba(125,211,252,.12)", color: SYSTEM_INK, fontSize: 14, letterSpacing: 1, cursor: "pointer", fontFamily: "inherit" },
  banner: { position: "absolute", top: safe.top("64px"), left: "50%", transform: "translateX(-50%)", padding: "10px 18px", background: "rgba(120,60,60,.9)", color: SYSTEM_INK, borderRadius: 10, cursor: "pointer", zIndex: 20, fontFamily: '"PingFang SC","Noto Sans SC","Microsoft YaHei",system-ui,sans-serif' },
  /** 平台署名：默认在左下角；标题画面的左下角有内容，由版式摆（见 screens/title.tsx）。浅色主题下垫一层深色底托，保证深色版 Logo 可读 */
  branding: { position: "absolute", left: safe.left("clamp(18px,2.5vw,44px)"), bottom: safe.bottom("16px"), zIndex: 30, opacity: 0.85 },
  brandingInline: { alignSelf: "center", opacity: 0.85 },
  brandingTop: { top: safe.top("12px"), bottom: "auto", zIndex: 2 },
  brandingPlate: { padding: "6px 12px", borderRadius: 999, background: "rgba(7,13,22,.72)", backdropFilter: "blur(6px)" },
});

/** 游戏画面的舞台与 HUD：背景、视频、立绘、黑场、顶栏、水印 */
import { safe } from "../layout";
import type { Styles, StyleKit } from "./kit";

export function stageStyles({ t, veil, glass, hl, overImage }: StyleKit): Styles {
  return {
    bg: { position: "absolute", inset: 0, width: "100%", height: "100%", objectFit: "cover" },
    videoStage: { position: "absolute", inset: 0 },
    blackCover: { position: "absolute", inset: 0, background: "#000", zIndex: 4, pointerEvents: "none" },
    // 透明底：首帧出来前露出下面的背景图；A/B 槽翻转靠 opacity 过渡交叉淡化
    bgVideo: { position: "absolute", inset: 0, width: "100%", height: "100%", objectFit: "cover", transition: "opacity 400ms ease" },
    bgFallback: { position: "absolute", inset: 0, background: t.stageBg },
    sprites: { position: "absolute", inset: "0 0 22vh", display: "flex", alignItems: "flex-end", justifyContent: "center", gap: "4vw", pointerEvents: "none" },
    sprite: { height: "68%", maxWidth: "34%", objectFit: "contain", filter: "drop-shadow(0 8px 24px rgba(0,0,0,.6))" },
    spritePlaceholder: { padding: "12px 20px", background: veil(0.6), color: t.ink, borderRadius: 12, fontSize: 18 },
    hud: { position: "absolute", top: safe.top("12px"), left: safe.left("16px"), right: safe.right("16px"), display: "flex", justifyContent: "space-between", alignItems: "center", zIndex: 5 },
    hint: { fontSize: 13, color: t.inkMute, letterSpacing: 2, ...overImage },
    /** 顶栏左侧：章名在前、状态提示在后（有章节的作品，ADR-064 E5） */
    hudLeft: { display: "flex", alignItems: "baseline", gap: 16, minWidth: 0 },
    hudChapter: { fontSize: 20, letterSpacing: 4, color: t.ink, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis", ...overImage },
    /** 画面层容器：只是包住背景、视频、立绘，不改变它们的定位（A9 推近用） */
    scene: { position: "absolute", inset: 0, transformOrigin: "50% 45%" },
    iconBtn: { marginLeft: 8, width: 34, height: 34, verticalAlign: "middle", borderRadius: 8, border: `1px solid ${glass(0.25)}`, background: veil(0.5), color: t.ink, cursor: "pointer", fontSize: 14 },
    iconBtnActive: { borderColor: t.hl, color: t.hl, background: hl(0.15) },
    /** 文字开关(自动播放):宽度随文字,与图标按钮同高 */
    textBtn: { width: "auto", minWidth: 34, padding: "0 10px", fontSize: 13, letterSpacing: 1 },
    brand: { position: "absolute", bottom: safe.bottom("8px"), left: 0, right: 0, textAlign: "center", fontSize: 11, color: t.inkFaint, letterSpacing: 2, zIndex: 5, ...overImage },
  };
}

/** 紧凑模式（手机横屏）覆盖：只改尺寸不改颜色 */
export const stageCompact: Styles = {
  hud: { top: safe.top("6px"), left: safe.left("10px"), right: safe.right("10px") },
  iconBtn: { width: 40, height: 40, marginLeft: 6 },
  hint: { fontSize: 12, letterSpacing: 1 },
  hudLeft: { gap: 10 },
  hudChapter: { fontSize: 15, letterSpacing: 2 },
  brand: { display: "none" },
  sprites: { inset: "0 0 30%" },
};

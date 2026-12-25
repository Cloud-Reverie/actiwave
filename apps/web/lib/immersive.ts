/** Only playback owns the whole viewport. Editors retain the workspace frame. */
export function isImmersivePath(pathname: string | null | undefined): boolean {
  return /^(?:\/works\/[^/]+|\/create\/projects\/[^/]+)\/play\/?$/.test(
    pathname ?? "",
  );
}
/** 画布页:内容铺满工作区,自己滚动 */
export function isCanvasPath(pathname: string | null | undefined): boolean {
  return /^\/create\/projects\/[^/]+(?:\/route|\/graph(?:\/shot\/[^/]+)?)?\/?$/.test(
    pathname ?? "",
  );
}
/** 带右侧素材栏的页面(ADR-051):剧情、分镜画布和人物与场景 */
export function hasAssetDock(pathname: string | null | undefined): boolean {
  return /^\/create\/projects\/[^/]+\/(?:codex|graph(?:\/shot\/[^/]+)?)\/?$/.test(pathname ?? "");
}
export function projectIdFromPath(pathname: string): string | null {
  return pathname.match(/^\/create\/projects\/([^/]+)(?:\/|$)/)?.[1] ?? null;
}

/**
 * 作品主题在这一页的生效档位（ADR-053，规格 §5）：
 * - full：内容层全部随主题（作品结构画布、剧情长卷、章节路线、试玩）；工作区同 ambient 跟主题明暗与色板。
 * - ambient：工作区跟主题明暗与色板、标题字体随主题（概览、人物与场景、分镜编辑、画面与视频、路径表、发布；2026-12-08 修订）。
 * - none：不跟主题。
 */
export type ThemeTier = "full" | "ambient" | "none";

export function themeTierOf(pathname: string | null | undefined): ThemeTier {
  const p = (pathname ?? "").replace(/\/$/, "");
  const m = p.match(/^\/create\/projects\/([^/]+)(\/.*)?$/);
  if (!m || m[1] === "new") return "none";
  const rest = m[2] ?? "";
  if (rest === "" || rest === "/graph" || rest === "/route" || rest === "/play") return "full";
  if (/^\/(overview|codex|publish|frames|paths|translate)$/.test(rest) || /^\/graph\/shot\/[^/]+$/.test(rest)) return "ambient";
  return "none";
}

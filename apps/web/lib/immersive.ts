/** Only playback owns the whole viewport. Editors retain the workspace frame. */
export function isImmersivePath(pathname: string | null | undefined): boolean {
  return /^(?:\/works\/[^/]+|\/create\/projects\/[^/]+)\/play\/?$/.test(
    pathname ?? "",
  );
}
export function isCanvasPath(pathname: string | null | undefined): boolean {
  return /^\/create\/projects\/[^/]+(?:\/codex|\/graph(?:\/shot\/[^/]+)?)?\/?$/.test(
    pathname ?? "",
  );
}
export function projectIdFromPath(pathname: string): string | null {
  return pathname.match(/^\/create\/projects\/([^/]+)(?:\/|$)/)?.[1] ?? null;
}

/**
 * 作品主题在这一页的生效档位（ADR-053，规格 §5）：
 * - full：内容层全部随主题（作品结构画布、剧情长卷、试玩）；平台层不变。
 * - ambient：平台主色一组、标题字体随主题，页面始终浅色（概览、设定集、分镜编辑、发布）。
 * - none：不跟主题。
 */
export type ThemeTier = "full" | "ambient" | "none";

export function themeTierOf(pathname: string | null | undefined): ThemeTier {
  const p = (pathname ?? "").replace(/\/$/, "");
  const m = p.match(/^\/create\/projects\/([^/]+)(\/.*)?$/);
  if (!m || m[1] === "new") return "none";
  const rest = m[2] ?? "";
  if (rest === "" || rest === "/graph" || rest === "/play") return "full";
  if (/^\/(overview|codex|publish)$/.test(rest) || /^\/graph\/shot\/[^/]+$/.test(rest)) return "ambient";
  return "none";
}

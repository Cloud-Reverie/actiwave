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

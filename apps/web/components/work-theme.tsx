"use client";

/**
 * 作品主题作用域（ADR-053，规格 §5–§6；2026-12-08 修订：作品页工作区跟主题明暗与色板）。
 * - 没有主题（null = 凌波）时不设任何变量：tokens.css 的默认值就是凌波，外观与现状完全一致。
 * - full / ambient 两档都设工作区一组（deriveWorkspaceTokens）：深色主题整块换夜色，浅色主题染主题底色。
 *   同一组也设在 body 上，顶栏、侧栏、页脚与弹层一起跟主题，离开作品即还原。
 * - full 档另设内容层 --sc-*；ambient 档另设标题字体。
 * - 作品数据到达前标记 pending，主内容先不显示，避免先闪平台蓝再换色。
 */
import { useCreatorProject } from "@actiwave/api/react";
import { deriveIslandTokens, deriveWorkspaceTokens, resolveTheme, workspaceIsDark } from "@actiwave/theme";
import { useLayoutEffect, useMemo, type CSSProperties } from "react";
import { isImmersivePath, projectIdFromPath, themeTierOf, type ThemeTier } from "@/lib/immersive";

export interface WorkTheme {
  tier: ThemeTier;
  style: CSSProperties | undefined;
  pending: boolean;
  /** 这一页的工作区是夜色（深色主题） */
  dark: boolean;
}

export function useWorkTheme(pathname: string): WorkTheme {
  const tier = themeTierOf(pathname);
  const projectId = tier === "none" ? "" : (projectIdFromPath(pathname) ?? "");
  const query = useCreatorProject(projectId);
  const theme = tier === "none" ? null : (query.data?.theme ?? null);
  // 浮岛一组也带上：页头里的航标岛（分镜工作台）不在 .canvas-frame 里
  const workspace = useMemo(
    () => (theme ? { ...deriveIslandTokens(theme), ...deriveWorkspaceTokens(theme) } : null),
    [theme],
  );
  const style = useMemo(() => {
    if (!theme || !workspace) return undefined;
    const derived = resolveTheme(theme);
    return { ...derived.scroll, "--font-title": derived.ambient["--font-title"], ...workspace } as CSSProperties;
  }, [theme, workspace]);
  const dark = !!theme && workspaceIsDark(theme);
  // 试玩页整屏归播放器皮肤，不动 body
  useBodyWorkspace(isImmersivePath(pathname) ? null : workspace, dark);
  return { tier, style, pending: tier !== "none" && query.isPending && query.fetchStatus !== "idle", dark };
}

/** 顶栏、侧栏、页脚和挂在 body 上的弹层不在主内容容器里：同一组变量设在 body 上 */
function useBodyWorkspace(vars: Record<string, string> | null, dark: boolean) {
  useLayoutEffect(() => {
    if (!vars) return;
    const body = document.body;
    body.dataset.workTheme = dark ? "night" : "day";
    for (const [k, v] of Object.entries(vars)) body.style.setProperty(k, v);
    return () => {
      delete body.dataset.workTheme;
      for (const k of Object.keys(vars)) body.style.removeProperty(k);
    };
  }, [vars, dark]);
}

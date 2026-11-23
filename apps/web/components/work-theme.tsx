"use client";

/**
 * 作品主题作用域（ADR-053，规格 §5–§6）：按页面档位把作品主题变成 CSS 变量，设在创作端主内容容器上。
 * - 没有主题（null = 凌波）时不设任何变量：tokens.css 的默认值就是凌波，外观与现状完全一致。
 * - full 档只设内容层 --sc-*；ambient 档另设平台主色一组与标题字体（页面仍是浅色）。
 * - 作品数据到达前标记 pending，主内容先不显示，避免先闪平台蓝再换色。
 */
import { useCreatorProject } from "@actiwave/api/react";
import { resolveTheme } from "@actiwave/theme";
import { useMemo, type CSSProperties } from "react";
import { projectIdFromPath, themeTierOf, type ThemeTier } from "@/lib/immersive";

export function useWorkTheme(pathname: string): { tier: ThemeTier; style: CSSProperties | undefined; pending: boolean } {
  const tier = themeTierOf(pathname);
  const projectId = tier === "none" ? "" : (projectIdFromPath(pathname) ?? "");
  const query = useCreatorProject(projectId);
  const theme = query.data?.theme ?? null;
  const style = useMemo(() => {
    if (!theme || tier === "none") return undefined;
    const derived = resolveTheme(theme);
    return (tier === "ambient" ? { ...derived.scroll, ...derived.ambient } : derived.scroll) as CSSProperties;
  }, [theme, tier]);
  return { tier, style, pending: tier !== "none" && query.isPending && query.fetchStatus !== "idle" };
}

"use client";

/**
 * 作品内页面的眉标:作品名(+ 主题三色点与主题名)。
 * 页头统一成「眉标 = 作品名,大标题 = 页面名,一行说明」(UI 巡检 2026-12),
 * 画布类页面(作品结构、剧情分支)用自己的紧凑顶栏,不用这个。
 */
import { useCreatorProject } from "@actiwave/api/react";

export function WorkEyebrow({ projectId }: { projectId: string }) {
  const { data: project } = useCreatorProject(projectId);
  // 加载前占住一行高度,避免标题跳动
  if (!project) return <div className="eyebrow work-eyebrow" aria-hidden>&nbsp;</div>;
  const theme = project.theme;
  return (
    <div className="eyebrow work-eyebrow">
      {theme && (
        <span className="work-eyebrow-swatches" aria-hidden>
          {[theme.palette.primary, theme.palette.exit, theme.palette.accent].map((c, i) => (
            <i key={i} style={{ background: c }} />
          ))}
        </span>
      )}
      <span className="work-eyebrow-title">{project.title}</span>
      {theme && <span>主题 · {theme.name}</span>}
    </div>
  );
}

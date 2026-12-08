"use client";

/**
 * 氛围档页面的作品眉标（替代原来的封面横幅）：主题三色点 + 作品名 · 主题名，平台层浅色排版。
 * 作品没有主题（凌波）时显示页面自己的英文眉标。
 */
import { useCreatorProject } from "@actiwave/api/react";

export function WorkEyebrow({
  projectId,
  fallback,
  showTitle = true,
}: {
  projectId: string;
  fallback: string;
  showTitle?: boolean;
}) {
  const { data: project } = useCreatorProject(projectId);
  const theme = project?.theme;
  if (!project || !theme) return <div className="eyebrow">{fallback}</div>;
  return (
    <div className="eyebrow work-eyebrow">
      <span className="work-eyebrow-swatches" aria-hidden>
        {[theme.palette.primary, theme.palette.exit, theme.palette.accent].map((c, i) => (
          <i key={i} style={{ background: c }} />
        ))}
      </span>
      {showTitle && <span className="work-eyebrow-title">{project.title}</span>}
      <span>主题 · {theme.name}</span>
    </div>
  );
}

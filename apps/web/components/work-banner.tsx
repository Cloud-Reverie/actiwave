"use client";

/**
 * 作品封面横幅（ADR-053 氛围档，规格 §5）：封面虚化 + 主题洗色 + 纹理，概览与设定集顶部使用。
 * 作品没有主题（凌波）时不显示，页面外观与现状一致。
 */
import { useCreatorProject } from "@actiwave/api/react";
import { ScrollBackdrop, ScrollThemeScope } from "@actiwave/runtime-react/scroll";

export function WorkBanner({ projectId, compact = false }: { projectId: string; compact?: boolean }) {
  const { data: project } = useCreatorProject(projectId);
  if (!project?.theme) return null;
  return (
    <ScrollThemeScope theme={project.theme} className={`work-banner${compact ? " compact" : ""}`}>
      <ScrollBackdrop coverUrl={project.coverUrl} />
      <div className="work-banner-text">
        <strong>{project.title}</strong>
        <span>主题 · {project.theme.name}</span>
      </div>
    </ScrollThemeScope>
  );
}

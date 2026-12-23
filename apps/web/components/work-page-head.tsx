"use client";

/**
 * 作品内页面的页头(ADR-093):作品名在上,大标题那一行右边接着放切换整页的标签,最右是这一页的操作。
 * 有标签的页面不写说明,把高度让给正文;只在卡片里起筛选作用的小标签留在卡片里,不放到这里。
 */
import type { ReactNode } from "react";
import { WorkEyebrow } from "./work-eyebrow";

export function WorkPageHead({ projectId, title, tabs, actions }: { projectId: string; title: string; tabs?: ReactNode; actions?: ReactNode }) {
  return (
    <header className="work-head">
      <WorkEyebrow projectId={projectId} />
      <div className="work-head-row">
        <h1>{title}</h1>
        {tabs}
        {actions && <div className="work-head-actions">{actions}</div>}
      </div>
    </header>
  );
}

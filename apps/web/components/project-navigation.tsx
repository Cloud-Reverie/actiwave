import { Tabs } from "@/components/tabs";
import { PROJECT_PAGES, type ProjectPage } from "@/lib/project-nav";

/** 手机横屏(侧栏收进抽屉)时页内的入口;其余档位由侧栏和底栏负责(form-factors.css) */
export function ProjectNavigation({ id, active }: { id: string; active: ProjectPage["key"] }) {
  return (
    <Tabs
      className="project-tabs"
      variant="line"
      label="作品模块"
      value={active}
      items={PROJECT_PAGES.map((p) => ({ value: p.key, label: p.label, href: `/create/projects/${id}${p.path}` }))}
    />
  );
}

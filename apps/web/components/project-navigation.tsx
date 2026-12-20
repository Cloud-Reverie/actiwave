import { Tabs } from "@/components/tabs";

export function ProjectNavigation({
  id,
  active,
}: {
  id: string;
  active: string;
}) {
  const base = `/create/projects/${id}`;
  const links = [
    ["overview", "概览", `${base}/overview`],
    ["structure", "作品结构", base],
    ["codex", "人物与场景", `${base}/codex`],
    ["graph", "剧情分支", `${base}/graph`],
    ["frames", "首帧墙", `${base}/frames`],
    ["paths", "路径表", `${base}/paths`],
    ["translate", "翻译", `${base}/translate`],
    ["publish", "发布", `${base}/publish`],
  ];
  return (
    <Tabs
      className="project-tabs"
      variant="line"
      label="作品模块"
      value={active}
      items={links.map(([key, label, href]) => ({ value: key!, label: label!, href: href! }))}
    />
  );
}

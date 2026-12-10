import Link from "next/link";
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
    <nav className="project-tabs" aria-label="作品模块">
      {links.map(([key, label, href]) => (
        <Link
          key={key}
          href={href!}
          className={key === active ? "active" : ""}
          aria-current={key === active ? "page" : undefined}
        >
          {label}
        </Link>
      ))}
    </nav>
  );
}

import type { ProjectTab } from "./project-prefetch";

/**
 * 作品里的五个入口(ADR-094):侧栏、手机底栏、手机横屏的页内标签共用一份。
 * 其余页面归在它们下面,进去时对应的入口亮着:作品结构从概览的「编辑设定」进,章节路线和路径表是剧情的标签,翻译从发布的「更多设置」进。
 */
export interface ProjectPage {
  key: Extract<ProjectTab, "overview" | "graph" | "codex" | "frames" | "publish">;
  label: string;
  /** 手机底栏、侧栏收成图标时用的两个字 */
  short: string;
  /** 接在 /create/projects/{id} 后面 */
  path: string;
}

export const PROJECT_PAGES: readonly ProjectPage[] = [
  { key: "overview", label: "概览", short: "概览", path: "/overview" },
  { key: "graph", label: "剧情", short: "剧情", path: "/graph" },
  { key: "codex", label: "人物与场景", short: "人物", path: "/codex" },
  { key: "frames", label: "画面与视频", short: "画面", path: "/frames" },
  { key: "publish", label: "发布", short: "发布", path: "/publish" },
];

const OWNER: Record<string, ProjectPage["key"]> = {
  "": "overview",
  overview: "overview",
  graph: "graph",
  route: "graph",
  paths: "graph",
  codex: "codex",
  frames: "frames",
  publish: "publish",
  translate: "publish",
};

/** 这个地址归在哪个入口下面;不在作品里时为 null */
export function projectPageOf(pathname: string | null | undefined): ProjectPage["key"] | null {
  const m = (pathname ?? "").match(/^\/create\/projects\/([^/]+)(?:\/([^/]*))?/);
  if (!m || m[1] === "new") return null;
  return OWNER[m[2] ?? ""] ?? null;
}

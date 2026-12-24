/**
 * 画布栈的纯逻辑（ADR-017/071）：URL → 栈、每层的名字与图标、「最近」列表。
 * 组件在 components/canvas-stack.tsx。
 */
import type { IslandIconName } from "@/components/icons";

export type CanvasKind = "project" | "codex" | "route" | "graph" | "shot";

/** 每层的名字与图标；当前层胶囊用潮域色（--realm-*） */
export const LAYER: Record<CanvasKind, { name: string; icon: IslandIconName }> = {
  project: { name: "作品结构", icon: "hub" },
  codex: { name: "人物与场景", icon: "codex" },
  route: { name: "章节路线", icon: "route" },
  graph: { name: "剧情", icon: "graph" },
  shot: { name: "分镜", icon: "shot" },
};

export interface CanvasLayer {
  kind: CanvasKind;
  url: string; // 目标路由（点球/后退导航到这里）
  label: string; // 层名
}

/** 从路径推导画布栈（仅在沉浸画布路由下非空；栈底是作品层） */
export function deriveCanvasStack(pathname: string): {
  layers: CanvasLayer[];
  depth: number;
} {
  // /create/projects/{id}[/graph[/shot/{shotId}] | /route | /codex]
  const m = pathname.match(
    /^\/create\/projects\/([^/]+)(\/graph|\/route|\/codex)?(\/shot\/([^/]+))?\/?$/,
  );
  if (!m) return { layers: [], depth: -1 };
  const projectId = m[1]!;
  const branch = m[2]; // "/graph" | "/route" | "/codex" | undefined
  const shotId = m[4];
  const base = `/create/projects/${projectId}`;
  const layers: CanvasLayer[] = [{ kind: "project", url: base, label: LAYER.project.name }];
  if (branch === "/codex") layers.push({ kind: "codex", url: `${base}/codex`, label: LAYER.codex.name });
  if (branch === "/route") layers.push({ kind: "route", url: `${base}/route`, label: LAYER.route.name });
  if (branch === "/graph") layers.push({ kind: "graph", url: `${base}/graph`, label: LAYER.graph.name });
  if (shotId) layers.push({ kind: "shot", url: `${base}/graph/shot/${shotId}`, label: LAYER.shot.name });
  return { layers, depth: layers.length - 1 };
}

// ---------- 最近（sessionStorage，最多 3 个，不含当前页） ----------

export interface RecentEntry {
  href: string;
  label: string;
}
const RECENT_MAX = 3;
export const recentKey = (projectId: string) => `canvas-nav-recent:${projectId}`;

/** 把当前页记进最近列表（去重、最新在前），返回不含当前页的前 3 个 */
export function pushRecent(list: RecentEntry[], entry: RecentEntry): RecentEntry[] {
  return [entry, ...list.filter((e) => e.href !== entry.href)].slice(0, RECENT_MAX + 1);
}
export const recentOthers = (list: RecentEntry[], href: string) =>
  list.filter((e) => e.href !== href).slice(0, RECENT_MAX);



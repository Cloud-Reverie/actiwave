/**
 * 作品画布 · 纯函数层:中心辐射布局、边表、localStorage 位置缓存。
 * 结构固定(hub + 五卫星 + 变量子卡),自动布局完全可算;
 * 用户拖动位置存 localStorage(视图态,不进服务端——ADR 与 graph 布局一致,
 * 后续确有跨设备同步需求再落库)。
 */
import type { Node, Edge } from "@xyflow/react";
import { MarkerType } from "@xyflow/react";

export type LayoutMap = Record<string, { x: number; y: number }>;

/** localStorage 位置缓存(仅记用户手动拖动;节点删除后残留 key 自动失效) */
export const canvasPosKeyOf = (projectId: string) => `actiwave.project-canvas:v1:${projectId}`;

function loadJson<T>(key: string): T | null {
  if (typeof window === "undefined") return null;
  const raw = window.localStorage.getItem(key);
  if (!raw) return null;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return null;
  }
}

export function loadLocalPositions(key: string): LayoutMap {
  return loadJson<LayoutMap>(key) ?? {};
}

export function saveLocalPositions(key: string, pos: LayoutMap): void {
  try {
    window.localStorage.setItem(key, JSON.stringify(pos));
  } catch {
    // 私密模式/配额满:视图态缓存,静默放弃
  }
}

/** 中心辐射自动布局:hub 居中,premise/style 左列,codex 正下,vars 右上;
 *  主角链(ADR-028 主角集改造):hub → 主角集卡(左下)→ 角色行卡纵排 → 剧情线卡右列;
 *  变量子卡在 vars 右侧纵向排。 */
export function projectCanvasLayout(
  variableKeys: string[],
  castKeys: string[],
  lineSlugs: string[],
): LayoutMap {
  const pos: LayoutMap = {
    hub: { x: 0, y: 0 },
    premise: { x: -430, y: -170 },
    style: { x: -430, y: 170 },
    codex: { x: 0, y: 340 },
    selection: { x: -430, y: 340 }, // 主角集(开局选角;双击开 SideSheet)
    vars: { x: 430, y: -170 },
  };
  castKeys.forEach((k, i) => {
    // 行卡放中左列(设定集下方):到右侧线卡的边短且不横穿设定集
    pos[k] = { x: -100, y: 580 + i * 150 };
  });
  lineSlugs.forEach((slug, i) => {
    pos[`line:${slug}`] = { x: 430, y: 170 + i * 150 };
  });
  variableKeys.forEach((k, i) => {
    pos[`var:${k}`] = { x: 830, y: -230 + i * 120 };
  });
  return pos;
}

/** hub 接收边的落点方位:按卡片相对位置取主轴(左右为主、正下用底) */
function hubSideOf(target: { x: number; y: number }): "in-l" | "in-r" | "in-b" {
  if (Math.abs(target.x) >= Math.abs(target.y)) return target.x < 0 ? "in-l" : "in-r";
  return "in-b";
}

/** hub 发出边的起点方位(主角链:主角集在左下) */
function hubOutSideOf(target: { x: number; y: number }): "out-l" | "out-b" {
  return Math.abs(target.x) >= Math.abs(target.y) ? "out-l" : "out-b";
}

export interface CastEdgeRow {
  /** 角色行卡节点 id(cast:{i}) */
  key: string;
  /** 该行绑定的剧情线 slug(空串=未绑定,不发线边) */
  lineSlug: string;
}

/** 四周卡片连向作品卡(hub),变量子卡连向变量总述卡;主角链:
 *  hub → 主角集 → 角色行卡 → 对应剧情线卡。箭头指下游方向。 */
export function projectCanvasEdges(
  variableKeys: string[],
  layout: LayoutMap,
  castRows: CastEdgeRow[],
  lineSlugs: string[],
): Edge[] {
  const satellites: Array<{ id: string; sourceHandle: string }> = [
    { id: "premise", sourceHandle: "r" },
    { id: "style", sourceHandle: "r" },
    { id: "codex", sourceHandle: "t" },
    { id: "vars", sourceHandle: "l" },
  ];
  const marker = { type: MarkerType.ArrowClosed, color: "#64748b" };
  const edges: Edge[] = satellites.map((s) => ({
    id: `${s.id}->hub`,
    source: s.id,
    target: "hub",
    sourceHandle: s.sourceHandle,
    targetHandle: hubSideOf(layout[s.id] ?? { x: 1, y: 0 }),
    style: { stroke: "#94a3b8", strokeWidth: 2 },
    markerEnd: marker,
  }));
  edges.push({
    id: "hub->selection",
    source: "hub",
    target: "selection",
    sourceHandle: hubOutSideOf(layout.selection ?? { x: -1, y: 1 }),
    targetHandle: "t",
    style: { stroke: "#94a3b8", strokeWidth: 2 },
    markerEnd: marker,
  });
  for (const row of castRows) {
    edges.push({
      id: `selection->${row.key}`,
      source: "selection",
      target: row.key,
      sourceHandle: "b",
      targetHandle: "t",
      style: { stroke: "#94a3b8", strokeWidth: 2 },
      markerEnd: marker,
    });
    if (row.lineSlug && lineSlugs.includes(row.lineSlug)) {
      edges.push({
        id: `${row.key}->line:${row.lineSlug}`,
        source: row.key,
        target: `line:${row.lineSlug}`,
        sourceHandle: "r",
        targetHandle: "l",
        style: { stroke: "#94a3b8", strokeWidth: 2 },
        markerEnd: marker,
      });
    }
  }
  for (const k of variableKeys) {
    edges.push({
      id: `var:${k}->vars`,
      source: `var:${k}`,
      target: "vars",
      sourceHandle: "l",
      targetHandle: "r",
      style: { stroke: "#cbd5e1", strokeWidth: 1.5 },
      markerEnd: { type: MarkerType.ArrowClosed, color: "#cbd5e1" },
    });
  }
  return edges;
}

/** 节点位置合成:自动布局为基,localStorage 有该节点则覆盖(只覆盖存在的节点) */
export function mergeLayout(base: LayoutMap, saved: LayoutMap): LayoutMap {
  const out: LayoutMap = {};
  for (const [id, p] of Object.entries(base)) out[id] = saved[id] ?? p;
  return out;
}

export function positionsOf(nodes: Node[]): LayoutMap {
  return Object.fromEntries(nodes.map((n) => [n.id, { x: n.position.x, y: n.position.y }]));
}

/** 卡片摘要:多行文本取首段截断(画布卡只放钩子,全量在 SideSheet 编辑) */
export function summarize(text: string, max = 64): string {
  const flat = text.replace(/\s+/g, " ").trim();
  return flat.length > max ? `${flat.slice(0, max)}…` : flat;
}

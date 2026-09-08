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

/** 四向布局(ADR-028 主角集改造):叙事根/画风在作品卡上方,设定集正下,
 *  变量总述卡在左(子卡再往左),主角集大卡在右(候选行内嵌),
 *  剧情线卡在最右列纵排(随主角增删)。 */
export function projectCanvasLayout(
  variableKeys: string[],
  lineSlugs: string[],
): LayoutMap {
  const pos: LayoutMap = {
    hub: { x: 0, y: 0 },
    premise: { x: -280, y: -330 },
    style: { x: 280, y: -330 },
    codex: { x: 0, y: 340 },
    vars: { x: -480, y: 0 },
    selection: { x: 500, y: 0 },
  };
  lineSlugs.forEach((slug, i) => {
    pos[`line:${slug}`] = { x: 920, y: (i - (lineSlugs.length - 1) / 2) * 170 };
  });
  // variableKeys 是完整节点 id(var:g:key / var:e:key,与 buildNodes/buildVarGroups 一致)
  variableKeys.forEach((k, i) => {
    pos[k] = { x: -900, y: -230 + i * 120 };
  });
  return pos;
}

/** hub 接收边的落点方位:按卡片相对位置取主轴(上下为主、左右次之) */
function hubSideOf(target: { x: number; y: number }): "in-l" | "in-r" | "in-t" | "in-b" {
  if (Math.abs(target.y) >= Math.abs(target.x)) return target.y < 0 ? "in-t" : "in-b";
  return target.x < 0 ? "in-l" : "in-r";
}

export interface CastEdgeRow {
  /** 主角集大卡内的行序(CastNode 行 handle id = row:{i}) */
  index: number;
  /** 该行绑定的剧情线 slug(空串=未绑定,不发线边) */
  lineSlug: string;
}

/** 四向卫星连向作品卡(premise/style/codex/vars);主角链:
 *  hub → 主角集 → 每个主角行 → 他的剧情线卡;变量子卡连向变量总述卡。 */
export function projectCanvasEdges(
  variableKeys: string[],
  layout: LayoutMap,
  castRows: CastEdgeRow[],
  lineSlugs: string[],
): Edge[] {
  const satellites: Array<{ id: string; sourceHandle: string }> = [
    { id: "premise", sourceHandle: "b" },
    { id: "style", sourceHandle: "b" },
    { id: "codex", sourceHandle: "t" },
    { id: "vars", sourceHandle: "r" },
  ];
  const marker = { type: MarkerType.ArrowClosed, color: "#64748b" };
  const edges: Edge[] = satellites.map((s) => ({
    id: `${s.id}->hub`,
    source: s.id,
    target: "hub",
    sourceHandle: s.sourceHandle,
    targetHandle: hubSideOf(layout[s.id] ?? { x: 0, y: 1 }),
    style: { stroke: "#94a3b8", strokeWidth: 2 },
    markerEnd: marker,
  }));
  edges.push({
    id: "hub->selection",
    source: "hub",
    target: "selection",
    sourceHandle: "out-r",
    targetHandle: "l",
    style: { stroke: "#94a3b8", strokeWidth: 2 },
    markerEnd: marker,
  });
  for (const row of castRows) {
    if (!row.lineSlug || !lineSlugs.includes(row.lineSlug)) continue;
    edges.push({
      id: `cast-row-${row.index}->line:${row.lineSlug}`,
      source: "selection",
      sourceHandle: `row:${row.index}`,
      target: `line:${row.lineSlug}`,
      targetHandle: "l",
      style: { stroke: "#94a3b8", strokeWidth: 2 },
      markerEnd: marker,
    });
  }
  for (const k of variableKeys) {
    edges.push({
      id: `${k}->vars`,
      source: k,
      target: "vars",
      sourceHandle: "r",
      targetHandle: "l",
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

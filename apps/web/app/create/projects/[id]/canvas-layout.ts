/**
 * 作品画布 · 纯函数层:中心辐射布局、边表、localStorage 位置缓存。
 * 结构固定(hub + 五卫星 + 变量子卡),自动布局完全可算;
 * 用户拖动位置存 localStorage(视图态,不进服务端——ADR 与 graph 布局一致,
 * 后续确有跨设备同步需求再落库)。
 */
import type { Node, Edge } from "@xyflow/react";
import { MarkerType } from "@xyflow/react";
import { displayVar, type VariableDecl } from "@actiwave/dsl";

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
  const marker = { type: MarkerType.ArrowClosed, color: "var(--edge-arrow)" };
  const edges: Edge[] = satellites.map((s) => ({
    id: `${s.id}->hub`,
    source: s.id,
    target: "hub",
    sourceHandle: s.sourceHandle,
    targetHandle: hubSideOf(layout[s.id] ?? { x: 0, y: 1 }),
    style: { stroke: "var(--edge)", strokeWidth: 2 },
    markerEnd: marker,
  }));
  edges.push({
    id: "hub->selection",
    source: "hub",
    target: "selection",
    sourceHandle: "out-r",
    targetHandle: "l",
    style: { stroke: "var(--edge)", strokeWidth: 2 },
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
      style: { stroke: "var(--edge)", strokeWidth: 2 },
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
      style: { stroke: "var(--edge)", strokeWidth: 1.5 },
      markerEnd: { type: MarkerType.ArrowClosed, color: "var(--edge-faint)" },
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

/** 变量卡引用小卡:引用该变量的剧情线(主角头像/名兜底线名) */
export interface VarRefView {
  lineSlug: string;
  lineTitle: string;
  count: number;
  name: string;
  avatarUrl: string | null;
}

/** 变量卡分组(ADR-028 变量卡合卡):全局变量一张卡,同名实体变量合成一张组卡;
 *  全局与实体同名时仍是两张卡(语义不同),组卡引用小卡按线合并(count 相加)。 */
export interface VarGroupView {
  /** 节点 id / 布局锚:var:g:{key} | var:e:{key} */
  id: string;
  displayKey: string;
  isEntity: boolean;
  entityCount: number;
  type: string;
  /** 各声明初值去重;不同值以 / 连接 */
  initialText: string;
  /** 全部声明为 number 且 min/max 一致才显示 */
  range: string | null;
  refs: VarRefView[];
  /** 组内各声明引用合计(删除拦截/列表展示) */
  usageTotal: number;
  /** 列表/双击编辑打开的声明锚(单声明组;多声明组=第一个声明,归属卡可切换) */
  firstDeclId: string;
}

export function buildVarGroups(
  variables: VariableDecl[],
  varRefs: Record<string, VarRefView[]>,
  usage: Record<string, number>,
): VarGroupView[] {
  const map = new Map<string, VariableDecl[]>();
  for (const v of variables) {
    const gk = v.entity ? `e:${v.key}` : `g:${v.key}`;
    const bucket = map.get(gk);
    if (bucket) bucket.push(v);
    else map.set(gk, [v]);
  }
  const out: VarGroupView[] = [];
  for (const [gk, decls] of map) {
    const isEntity = gk.startsWith("e:");
    // refs 组内合并:同线 count 相加,保持首见顺序
    const merged = new Map<string, VarRefView>();
    for (const dcl of decls) {
      for (const r of varRefs[displayVar(dcl.entity, dcl.key)] ?? []) {
        const ex = merged.get(r.lineSlug);
        merged.set(r.lineSlug, ex ? { ...r, count: ex.count + r.count } : { ...r });
      }
    }
    // 初值去重;number 范围仅当全部声明一致才展示
    const v0 = decls[0];
    if (!v0) continue;
    const initials = [...new Set(decls.map((v) => String(v.initial)))];
    let range: string | null = null;
    if (decls.every((v) => v.type === "number")) {
      const bounds = decls.map((v) => `${v.min ?? ""}|${v.max ?? ""}`);
      if (new Set(bounds).size === 1 && (v0.min !== undefined || v0.max !== undefined)) {
        range = `${v0.min ?? "-∞"} ~ ${v0.max ?? "∞"}`;
      }
    }
    out.push({
      id: `var:${gk}`,
      displayKey: v0.key,
      isEntity,
      entityCount: isEntity ? decls.length : 1,
      type: v0.type,
      initialText: initials.join("/"),
      range,
      refs: [...merged.values()],
      usageTotal: decls.reduce((sum, v) => sum + (usage[displayVar(v.entity, v.key)] ?? 0), 0),
      firstDeclId: `${v0.entity ?? ""}.${v0.key}`,
    });
  }
  return out;
}

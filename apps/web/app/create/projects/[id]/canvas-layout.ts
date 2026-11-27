/**
 * 作品结构画布 · 纯函数层:从左到右的故事流布局(ADR-060)、边表、localStorage 位置缓存。
 * 结构固定(根基三卡 + 作品 + 主角 + 剧情线 + 变量条),自动布局完全可算;
 * 用户拖动位置存 localStorage(视图态,不进服务端——ADR 与 graph 布局一致,
 * 后续确有跨设备同步需求再落库)。
 */
import type { Node, Edge } from "@xyflow/react";
import { displayVar, type VariableDecl } from "@actiwave/dsl";

export type LayoutMap = Record<string, { x: number; y: number }>;

/** localStorage 位置缓存(仅记用户手动拖动;节点删除后残留 key 自动失效) */
export const canvasPosKeyOf = (projectId: string) => `actiwave.project-canvas:v2:${projectId}`;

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

/** 卡片尺寸(节点盒;与 canvas-parts 的卡片组件一致) */
export const CARD = {
  root: { w: 230, h: 128 },
  hub: { w: 250, h: 236 },
  cast: { w: 230, h: 92 },
  line: { w: 210, h: 160 },
} as const;
export type CardKind = keyof typeof CARD;

const COL = { root: 0, hub: 320, cast: 650, line: 960 } as const;
const ROW = 178;
const ROOT_ROW = 150;
/** 变量条宽度:横跨四列 */
export const VARS_WIDTH = COL.line + CARD.line.w;

const top = (kind: CardKind, cy: number) => cy - CARD[kind].h / 2;

/**
 * 从左到右的故事流(ADR-060):根基 → 作品 → 主角 → 剧情线,变量条在最下方。
 * 每位主角一行,剧情线与它绑定的第一位主角同行;未绑定的线接在下面。
 * 没有主角时主角列放一张占位卡。坐标都是卡片左上角,整体以作品卡为纵向中心。
 */
export function projectCanvasLayout(castLines: string[], lineSlugs: string[]): LayoutMap {
  const rowsOfLine = new Map<string, number>();
  castLines.forEach((slug, i) => {
    if (slug && lineSlugs.includes(slug) && !rowsOfLine.has(slug)) rowsOfLine.set(slug, i);
  });
  const castRows = Math.max(castLines.length, 1);
  let next = castRows;
  for (const slug of lineSlugs) if (!rowsOfLine.has(slug)) rowsOfLine.set(slug, next++);
  const rows = Math.max(next, 1);
  const rowY = (i: number) => (i - (rows - 1) / 2) * ROW;

  const pos: LayoutMap = {
    premise: { x: COL.root, y: top("root", -ROOT_ROW) },
    style: { x: COL.root, y: top("root", 0) },
    codex: { x: COL.root, y: top("root", ROOT_ROW) },
    hub: { x: COL.hub, y: top("hub", 0) },
  };
  if (castLines.length === 0) pos.selection = { x: COL.cast, y: top("root", rowY(0)) };
  castLines.forEach((_, i) => {
    pos[`cast:${i}`] = { x: COL.cast, y: top("cast", rowY(i)) };
  });
  for (const [slug, i] of rowsOfLine) pos[`line:${slug}`] = { x: COL.line, y: top("line", rowY(i)) };
  const bottom = Math.max(ROOT_ROW + CARD.root.h / 2, CARD.hub.h / 2, rowY(rows - 1) + CARD.line.h / 2);
  pos.vars = { x: COL.root, y: bottom + 70 };
  return pos;
}

export interface CastEdgeRow {
  /** 主角卡序号(节点 id = cast:{i}) */
  index: number;
  /** 该主角绑定的剧情线 slug(空串=未绑定,不发线边) */
  lineSlug: string;
}

/** 根基 → 作品 → 主角 → 剧情线;没有主角时占位卡连向各线(虚线),未被任何主角绑定的线由作品卡虚线直连 */
export function projectCanvasEdges(castRows: CastEdgeRow[], lineSlugs: string[]): Edge[] {
  const edge = (source: string, target: string, muted = false): Edge => ({
    id: `${source}->${target}`,
    source,
    target,
    sourceHandle: "r",
    targetHandle: "l",
    type: "track",
    data: { muted },
    deletable: false,
    focusable: false,
  });
  const edges: Edge[] = ["premise", "style", "codex"].map((id) => edge(id, "hub"));
  if (castRows.length === 0) {
    edges.push(edge("hub", "selection"));
    for (const slug of lineSlugs) edges.push(edge("selection", `line:${slug}`, true));
    return edges;
  }
  const bound = new Set<string>();
  for (const row of castRows) {
    edges.push(edge("hub", `cast:${row.index}`));
    if (row.lineSlug && lineSlugs.includes(row.lineSlug)) {
      bound.add(row.lineSlug);
      edges.push(edge(`cast:${row.index}`, `line:${row.lineSlug}`));
    }
  }
  for (const slug of lineSlugs) if (!bound.has(slug)) edges.push(edge("hub", `line:${slug}`, true));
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

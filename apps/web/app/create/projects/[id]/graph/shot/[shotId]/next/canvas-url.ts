/**
 * 分镜页的网址状态(方案「分镜画布新布局」):选中的节点写进 ?node=,打开的弹层写进 ?edit=,
 * 刷新、分享链接、浏览器后退都回到同一处。AI 小秘书读同一对参数(层由所在页面决定)。
 * - 选中、取消选中:替换当前这条历史;
 * - 打开弹层:新增一条历史;弹层里 ← → 切换、连接栏里连跳:替换当前这条;所以后退一次就回到画布;
 * - 手机上只看不改:?edit= 按 ?node= 处理。
 * 其它参数(如 ?storyline=)原样保留。
 */
import { formatNodeRef, parseNodeRef, type NodeRef } from "@actiwave/canvas-model";

/** 新分镜页和旧页面并存到第 2B 期的切换;切换时去掉这一段 */
export const NEXT_SUFFIX = "/next";

export function shotPageHref(projectId: string, shotId: string, storyline?: string | null): string {
  const q = storyline ? `?storyline=${encodeURIComponent(storyline)}` : "";
  return `/create/projects/${projectId}/graph/shot/${encodeURIComponent(shotId)}${NEXT_SUFFIX}${q}`;
}

export interface CanvasUrlState {
  node?: NodeRef;
  edit?: NodeRef;
}

export function readCanvasUrl(search: URLSearchParams | null | undefined, opts: { readOnly?: boolean } = {}): CanvasUrlState {
  const edit = parseNodeRef(search?.get("edit"));
  const node = parseNodeRef(search?.get("node")) ?? edit;
  if (opts.readOnly) return node ? { node } : {};
  return { ...(node ? { node } : {}), ...(edit ? { edit } : {}) };
}

/** 新的查询串(带 ?;没有参数时是空串):打开弹层时选中跟着它 */
export function canvasSearch(search: URLSearchParams | null | undefined, next: CanvasUrlState): string {
  const params = new URLSearchParams(search ? search.toString() : "");
  params.delete("node");
  params.delete("edit");
  const node = next.edit ?? next.node;
  if (node) params.set("node", formatNodeRef(node));
  if (next.edit) params.set("edit", formatNodeRef(next.edit));
  const q = params.toString();
  return q ? `?${q.replace(/%3A/g, ":")}` : "";
}

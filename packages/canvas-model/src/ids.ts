/**
 * 节点引用「种类:标识」:选中写进网址 ?node=beat:b3,打开的弹层写进 ?edit=beat:b3。
 * 这是分镜页和 AI 小秘书之间唯一的选中约定(层由所在页面决定),解析和拼接两边共用这一对函数。
 */
import { NODE_KINDS, type NodeKind } from "./kinds";

export interface NodeRef {
  kind: NodeKind;
  id: string;
}

const KIND_SET: ReadonlySet<string> = new Set(NODE_KINDS);

export function formatNodeRef(ref: NodeRef): string {
  return `${ref.kind}:${ref.id}`;
}

/** 只在第一个冒号处分开(拍 id 的存量写法不一,可能自带冒号);种类不认识、标识为空或过长时返回 undefined */
export function parseNodeRef(value: string | null | undefined): NodeRef | undefined {
  if (!value) return undefined;
  const at = value.indexOf(":");
  if (at <= 0) return undefined;
  const kind = value.slice(0, at);
  const id = value.slice(at + 1);
  if (!KIND_SET.has(kind) || id.length === 0 || id.length > 200) return undefined;
  return { kind: kind as NodeKind, id };
}

export function sameNode(a: NodeRef | undefined, b: NodeRef | undefined): boolean {
  return !!a && !!b && a.kind === b.kind && a.id === b.id;
}

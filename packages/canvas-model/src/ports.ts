/**
 * 端口与连线规则:只有类型相同的输出口和输入口能连,连线的含义由目标端口决定,每条连线直接写进一个字段,没有单独的连线表。
 * 这里是纯函数,画布用它判断能不能松手,服务端用它检查保存上来的每一个操作。
 * 按模型能力亮灭(首帧、尾帧、参考图)在 port-state.ts。
 */
import type { NodeKind } from "./kinds";

/** 画面、视频、声音、触发、剧情、变量、设定 */
export const PORT_TYPES = ["image", "video", "sound", "trigger", "story", "variable", "setting"] as const;
export type PortType = (typeof PORT_TYPES)[number];

export const PORT_TYPE_LABELS: Record<PortType, string> = {
  image: "画面", video: "视频", sound: "声音", trigger: "触发", story: "剧情", variable: "变量", setting: "设定",
};

/** 容量:数字 = 最多几条;"many" = 不限;"model" = 按这一拍所用模型的上限(第 2A 期) */
export type PortCapacity = number | "many" | "model";

export interface PortSpec {
  id: string;
  dir: "in" | "out";
  type: PortType;
  label: string;
  capacity: PortCapacity;
  /** 每个选项一个口(选择的选项口):实际端口 id 是 `${id}:${选项 id}` */
  perOption?: boolean;
  /** 从第几期起可用;没写的首批就有 */
  phase?: "2A" | "3" | "4";
}

export const PORTS: Partial<Record<NodeKind, readonly PortSpec[]>> = {
  beat: [
    { id: "first", dir: "in", type: "image", label: "首帧", capacity: 1, phase: "2A" },
    { id: "last", dir: "in", type: "image", label: "尾帧", capacity: 1, phase: "2A" },
    { id: "refs", dir: "in", type: "image", label: "参考图", capacity: "model", phase: "2A" },
    { id: "sound", dir: "in", type: "sound", label: "声音", capacity: "many", phase: "4" },
    { id: "video", dir: "in", type: "video", label: "指定成片", capacity: 1 },
    { id: "videoOut", dir: "out", type: "video", label: "视频", capacity: "many" },
    { id: "lastFrame", dir: "out", type: "image", label: "末帧", capacity: "many", phase: "3" },
    { id: "trigger", dir: "out", type: "trigger", label: "触发", capacity: 1 },
  ],
  image: [
    { id: "refs", dir: "in", type: "image", label: "参考图", capacity: "model", phase: "2A" },
    { id: "image", dir: "out", type: "image", label: "画面", capacity: "many", phase: "2A" },
  ],
  video: [{ id: "video", dir: "out", type: "video", label: "视频", capacity: "many" }],
  sound: [{ id: "sound", dir: "out", type: "sound", label: "声音", capacity: "many", phase: "4" }],
  choice: [
    { id: "trigger", dir: "in", type: "trigger", label: "触发", capacity: 1 },
    { id: "idle", dir: "in", type: "video", label: "待机画面", capacity: 4 },
    { id: "option", dir: "out", type: "story", label: "选项", capacity: 1, perOption: true },
    { id: "effect", dir: "out", type: "variable", label: "效果", capacity: "many", perOption: true },
  ],
  shot: [
    { id: "in", dir: "in", type: "story", label: "剧情", capacity: "many" },
    { id: "out", dir: "out", type: "story", label: "默认去向", capacity: "many" },
  ],
  entity: [
    { id: "setting", dir: "out", type: "setting", label: "设定", capacity: "many" },
    { id: "portrait", dir: "out", type: "image", label: "定妆照 / 定场图", capacity: "many", phase: "2A" },
  ],
  variable: [
    { id: "write", dir: "in", type: "variable", label: "写入", capacity: "many" },
    { id: "read", dir: "out", type: "variable", label: "读取", capacity: "many" },
  ],
};

/** 已经开放的期次:写了期次、又不在这里的端口和连线还不能用 */
export const RELEASED_PHASES: ReadonlySet<string> = new Set(["2A"]);

/** 这个期次开放了没有(没写期次的首批就有) */
export function phaseReleased(phase: string | undefined): boolean {
  return phase === undefined || RELEASED_PHASES.has(phase);
}

/** 端口 id 拆成「口」和「选项 id」:option:opt_a → { port: "option", option: "opt_a" } */
export function splitPortId(portId: string): { port: string; option?: string } {
  const at = portId.indexOf(":");
  return at < 0 ? { port: portId } : { port: portId.slice(0, at), option: portId.slice(at + 1) };
}

export function portSpec(kind: NodeKind, portId: string): PortSpec | undefined {
  const { port, option } = splitPortId(portId);
  const spec = PORTS[kind]?.find((p) => p.id === port);
  if (!spec || !!spec.perOption !== (option !== undefined)) return undefined;
  return spec;
}

export interface EdgeEnd {
  kind: NodeKind;
  port: string;
}

/** 分镜层能编辑的连线:从哪个口到哪个口、写进哪个字段(方案「连线规则」一节) */
export interface EdgeRule {
  from: EdgeEnd;
  to: EdgeEnd;
  meaning: string;
  writes: string;
  phase?: "2A" | "3" | "4";
}

export const SHOT_EDGE_RULES: readonly EdgeRule[] = [
  { from: { kind: "image", port: "image" }, to: { kind: "beat", port: "first" }, meaning: "这一拍从这张图开始", writes: "画布板 beats[].first", phase: "2A" },
  { from: { kind: "image", port: "image" }, to: { kind: "beat", port: "last" }, meaning: "这一拍落在这张图", writes: "画布板 beats[].last", phase: "2A" },
  { from: { kind: "image", port: "image" }, to: { kind: "beat", port: "refs" }, meaning: "出视频时的参考", writes: "画布板 beats[].refs", phase: "2A" },
  { from: { kind: "entity", port: "portrait" }, to: { kind: "beat", port: "first" }, meaning: "这一拍从设定图开始", writes: "画布板 beats[].first", phase: "2A" },
  { from: { kind: "entity", port: "portrait" }, to: { kind: "beat", port: "refs" }, meaning: "出视频时的参考", writes: "画布板 beats[].refs", phase: "2A" },
  { from: { kind: "entity", port: "portrait" }, to: { kind: "image", port: "refs" }, meaning: "出这张图时参考谁", writes: "画布板 nodes[].refs", phase: "2A" },
  { from: { kind: "image", port: "image" }, to: { kind: "image", port: "refs" }, meaning: "出这张图时参考谁", writes: "画布板 nodes[].refs", phase: "2A" },
  { from: { kind: "beat", port: "lastFrame" }, to: { kind: "beat", port: "first" }, meaning: "接续上一拍末帧", writes: "画布板 beats[].first", phase: "3" },
  { from: { kind: "video", port: "video" }, to: { kind: "beat", port: "video" }, meaning: "这一拍直接播这段视频", writes: "剧本 Beat.video" },
  { from: { kind: "sound", port: "sound" }, to: { kind: "beat", port: "sound" }, meaning: "从这一拍开始播放", writes: "剧本 Beat.sounds", phase: "4" },
  { from: { kind: "beat", port: "trigger" }, to: { kind: "choice", port: "trigger" }, meaning: "这一拍播完弹出交互", writes: "剧本 choices[].anchorBeat" },
  { from: { kind: "choice", port: "option" }, to: { kind: "shot", port: "in" }, meaning: "选了就跳到那一镜", writes: "剧本 options[].goto" },
  { from: { kind: "choice", port: "effect" }, to: { kind: "variable", port: "write" }, meaning: "选了就改变量", writes: "剧本 options[].effects" },
  { from: { kind: "beat", port: "videoOut" }, to: { kind: "choice", port: "idle" }, meaning: "等玩家选择时循环播放", writes: "剧本 choices[].idle.clips" },
  { from: { kind: "video", port: "video" }, to: { kind: "choice", port: "idle" }, meaning: "等玩家选择时循环播放", writes: "剧本 choices[].idle.clips" },
];

/** 这条线能不能连:端口存在、方向对、类型相同,并且是分镜层登记过、期次已开放的连线(includeLater 连后面几期的一起算) */
export function shotEdgeRule(from: EdgeEnd, to: EdgeEnd, opts: { includeLater?: boolean } = {}): EdgeRule | undefined {
  const a = portSpec(from.kind, from.port);
  const b = portSpec(to.kind, to.port);
  if (!a || !b || a.dir !== "out" || b.dir !== "in" || a.type !== b.type) return undefined;
  const fp = splitPortId(from.port).port;
  const tp = splitPortId(to.port).port;
  const rule = SHOT_EDGE_RULES.find((r) => r.from.kind === from.kind && r.from.port === fp && r.to.kind === to.kind && r.to.port === tp);
  if (!rule || (!phaseReleased(rule.phase) && !opts.includeLater)) return undefined;
  return rule;
}

/** 从某个口拖出来新建时,菜单里能列的节点种类(类型匹配、本层允许新建) */
export function creatableFrom(end: EdgeEnd & { dir: "in" | "out" }, creatable: readonly NodeKind[], opts: { includeLater?: boolean } = {}): NodeKind[] {
  const port = splitPortId(end.port).port;
  const kinds = new Set<NodeKind>();
  for (const r of SHOT_EDGE_RULES) {
    if (!phaseReleased(r.phase) && !opts.includeLater) continue;
    if (end.dir === "in" && r.to.kind === end.kind && r.to.port === port && creatable.includes(r.from.kind)) kinds.add(r.from.kind);
    if (end.dir === "out" && r.from.kind === end.kind && r.from.port === port && creatable.includes(r.to.kind)) kinds.add(r.to.kind);
  }
  return [...kinds];
}

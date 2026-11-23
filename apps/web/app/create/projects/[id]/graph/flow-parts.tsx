"use client";

/**
 * 分支图画布 · React Flow 组件层:自定义节点/边/层级色带。
 * 多锚点:边可从右(r)/上(t)/下(b)出发,统一从左(l)进入;
 * 锚点圆点悬停卡片时显示,可从锚点拖出连线(onConnect)。
 */
import { useReactFlow, useStore, type EdgeProps, type NodeProps } from "@xyflow/react";
import {
  BaseEdge,
  EdgeLabelRenderer,
  Handle,
  Position,
  getBezierPath,
} from "@xyflow/react";
import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import { EDGE_INTERACTION, type EdgeInteraction, type EdgePref } from "./layout-core";
import { edgePath, type RoutingEnd, type RoutingRect, type Side } from "./edge-path";

function StartNode({ data }: NodeProps) {
  return (
    <div className="graph-node-start">
      ▶ 开始
      <Handle id="r" type="source" position={Position.Right} />
      <Handle id="t" type="source" position={Position.Top} />
      <Handle id="b" type="source" position={Position.Bottom} />
    </div>
  );
}

function ShotNode({ data }: NodeProps) {
  const d = data as {
    title: string;
    intent: string | null;
    missing?: boolean;
    onOpen?: (rect: DOMRect) => void;
  };
  return (
    <div
      className={`graph-node-shot${d.missing ? " missing" : ""}`}
      onDoubleClick={(e) => d.onOpen?.(e.currentTarget.getBoundingClientRect())}
      title="双击进入分镜画布 · 右键编辑"
    >
      <Handle id="l" type="target" position={Position.Left} />
      <h4>{d.title}</h4>
      {d.intent && <p>{d.intent}</p>}
      {d.missing && <p className="graph-node-warn">分镜不存在</p>}
      {/* 选择线四向锚:sl 左出/sr 右入/st 上入/sb 下入(错位偏移避免与守卫线锚点重叠) */}
      <Handle id="sl" type="source" position={Position.Left} style={{ top: "72%" }} />
      <Handle id="sr" type="target" position={Position.Right} style={{ top: "30%" }} />
      <Handle id="st" type="target" position={Position.Top} style={{ left: "30%" }} />
      <Handle id="sb" type="target" position={Position.Bottom} style={{ left: "30%" }} />
      <Handle id="r" type="source" position={Position.Right} />
      <Handle id="t" type="source" position={Position.Top} />
      <Handle id="b" type="source" position={Position.Bottom} />
    </div>
  );
}

/**
 * 结局节点:与分镜卡同构(ADR-018 结局同构化)——title/intent 卡、双击下钻结局分镜画布,
 * 唯一区别是没有出边锚点(结局没有后续)。琥珀色描边保留"图鉴感"。
 */
function EndingNode({ data }: NodeProps) {
  const d = data as {
    title: string;
    intent: string | null;
    missing?: boolean;
    onOpen?: (rect: DOMRect) => void;
  };
  return (
    <div
      className={`graph-node-shot ending${d.missing ? " missing" : ""}`}
      onDoubleClick={(e) => d.onOpen?.(e.currentTarget.getBoundingClientRect())}
      title="双击进入结局分镜画布 · 右键编辑"
    >
      <Handle id="l" type="target" position={Position.Left} />
      <Handle id="sr" type="target" position={Position.Right} style={{ top: "30%" }} />
      <Handle id="st" type="target" position={Position.Top} style={{ left: "30%" }} />
      <Handle id="sb" type="target" position={Position.Bottom} style={{ left: "30%" }} />
      <h4>{d.title}</h4>
      {d.intent && <p>{d.intent}</p>}
      {d.missing && <p className="graph-node-warn">结局分镜不存在</p>}
    </div>
  );
}

export const nodeTypes = { start: StartNode, shot: ShotNode, ending: EndingNode };

/**
 * 通用条件连线(判定线/选择线共用,交互由 data.interaction 配置,见 layout-core EdgeInteraction):
 * - 按住连线 → 抓**离鼠标较近的一端**(另一端不动);拖动中锚点沿该端允许边滑动(投影);
 *   松手按所在边提交该端偏好。端点方位数 > 1 才可拖(判定线目标仅左=不可拖)。
 * - 纯点击:interaction.noEdit 为假时通知页面打开「编辑连线」面板(判定线;选择线派生边无守卫可编)。
 * - label 用 HTML overlay 渲染,位置取贝塞尔曲线**真实中点**(渲染隐形路径后 getPointAtLength 采样)。
 * - 悬停高亮样式统一在 edges 层注入(markerEnd 已是引擎解析后的 url(#…),组件内改不了箭头色,P-25)。
 */
function GuardEdge(props: EdgeProps) {
  const measureRef = useRef<SVGPathElement | null>(null);
  const [mid, setMid] = useState<{ x: number; y: number } | null>(null);
  useEffect(() => {
    const el = measureRef.current;
    if (!el) return;
    const len = el.getTotalLength();
    if (!len) return;
    const pt = el.getPointAtLength(len / 2);
    setMid({ x: pt.x, y: pt.y });
  }, [props.sourceX, props.sourceY, props.targetX, props.targetY, props.sourceHandleId, props.targetHandleId]);
  const transform = useStore((s) => s.transform);
  const data = props.data as {
    danger?: boolean;
    routing?: "choice"; // 选择线:edgePath 分类路由
    dragAnchor?: { x: number; y: number; position: Position }; // 拖拽中的源端锚(覆盖现位)
    dragTargetAnchor?: { x: number; y: number; position: Position }; // 拖拽中的目标端锚
    interaction?: EdgeInteraction;
    onDragStart?: (end: "source" | "target") => void;
    onHover?: (hovered: boolean) => void;
  };
  const interaction: EdgeInteraction = data?.interaction ?? EDGE_INTERACTION.guard;
  // 拖拽中:被抓端锚点覆盖现位(跟随鼠标在允许边上的投影)
  const dragAnchor = data?.dragAnchor;
  const dragTargetAnchor = data?.dragTargetAnchor;
  const sx = dragAnchor ? dragAnchor.x : props.sourceX;
  const sy = dragAnchor ? dragAnchor.y : props.sourceY;
  const tx = dragTargetAnchor ? dragTargetAnchor.x : props.targetX;
  const ty = dragTargetAnchor ? dragTargetAnchor.y : props.targetY;
  const sPos =
    dragAnchor?.position ??
    (props.sourceHandleId === "t"
      ? Position.Top
      : props.sourceHandleId === "b"
        ? Position.Bottom
        : props.sourceHandleId === "l" || props.sourceHandleId === "sl"
          ? Position.Left
          : Position.Right);
  const tPos =
    dragTargetAnchor?.position ??
    (props.targetHandleId === "sr"
      ? Position.Right
      : props.targetHandleId === "st"
        ? Position.Top
        : props.targetHandleId === "sb"
          ? Position.Bottom
          : Position.Left);
  /** 按下连线:比较两端与鼠标的屏幕距离,抓较近端;较近端不可拖(方位数≤1)则回退另一端 */
  const grabNearestEnd = (ev: ReactPointerEvent) => {
    if (!data?.onDragStart) return;
    const [tX, tY, zoom] = transform;
    const sxScreen = sx * zoom + tX;
    const syScreen = sy * zoom + tY;
    const txScreen = tx * zoom + tX;
    const tyScreen = ty * zoom + tY;
    const dSource = Math.hypot(ev.clientX - sxScreen, ev.clientY - syScreen);
    const dTarget = Math.hypot(ev.clientX - txScreen, ev.clientY - tyScreen);
    const prefer: "source" | "target" = dSource <= dTarget ? "source" : "target";
    const sourceDraggable = interaction.sourceSides.length > 1;
    const targetDraggable = interaction.targetSides.length > 1;
    if (prefer === "target" && targetDraggable) data.onDragStart("target");
    else if (prefer === "source" && sourceDraggable) data.onDragStart("source");
    else if (sourceDraggable) data.onDragStart("source");
    else if (targetDraggable) data.onDragStart("target");
  };
  // 回跳边(左出→右入,如选择线连回左侧分镜):默认贝塞尔控制点与卡缝宽度成正比,
  // 两卡同排时缝隙只有几十像素,曲线被拉成近似直线(视觉太平)。
  // 改用固定外扩控制点的上拱弧线:水平外扩与垂直拱高都有下限,保证肉眼可见的弧度;
  // 两端高度差大时拱向顺坡(目标在下→下拱,在上→上拱),水平同排一律上拱。
  // 回跳边(左出→右入,如选择线连回左侧分镜):默认贝塞尔控制点与卡缝宽度成正比,
  // 两卡同排时缝隙只有几十像素,曲线被拉成近似直线(视觉太平)。
  // 路径选择:选择线(routing="choice")走 edgePath 分类路由(同侧 U/绕环,ADR-023 修订);
  // 拖拽中锚点坐标/方位实时替换,曲线随手拖动连续变形。
  const posSide = (p: Position): Side => (p === Position.Left ? "l" : p === Position.Right ? "r" : p === Position.Top ? "t" : "b");
  // 两端所属卡的实测矩形(edgePath 绕环走廊的间隙依据;顶层取 store,遵守 hooks 规则)
  const sourceRect = useStore((s) => {
    const n = s.nodeLookup.get(props.source ?? "");
    const p = n?.internals.positionAbsolute;
    return { x: p?.x ?? 0, y: p?.y ?? 0, w: n?.measured?.width ?? 188, h: n?.measured?.height ?? 80 };
  });
  const targetRect = useStore((s) => {
    const n = s.nodeLookup.get(props.target ?? "");
    const p = n?.internals.positionAbsolute;
    return { x: p?.x ?? 0, y: p?.y ?? 0, w: n?.measured?.width ?? 188, h: n?.measured?.height ?? 80 };
  });
  const defaultPath = getBezierPath({
    sourceX: sx,
    sourceY: sy,
    targetX: tx,
    targetY: ty,
    sourcePosition: sPos,
    targetPosition: tPos,
  })[0]!;
  const path =
    data?.routing === "choice"
      ? (edgePath(
          { x: sx, y: sy, side: posSide(sPos), rect: sourceRect } satisfies RoutingEnd,
          { x: tx, y: ty, side: posSide(tPos), rect: targetRect } satisfies RoutingEnd,
        ) ?? defaultPath)
      : defaultPath;
  // label 中心一律与曲线真实中点重合(白底胶囊压线一小段,归属明确——业界通行样式);
  // 直边同样贴中点(用户拍板:不要上浮例外,长文案压卡由布局错开解决)。
  const x = mid?.x ?? sx;
  const y = mid?.y ?? sy;
  const danger = Boolean(data?.danger);
  return (
    <>
      {/* 隐形测量路径:仅用于采样曲线中点 */}
      <path ref={measureRef} d={path} fill="none" stroke="none" />
      <BaseEdge id={props.id} path={path} markerEnd={props.markerEnd} style={props.style} />
      {/* 流光光珠:沿路径起点→终点滚动(与作品画布同款,SMIL 零 JS) */}
      <g className="canvas-flow-orb" pointerEvents="none">
        <circle r={6} style={{ fill: "var(--sky-glint)" }} opacity={0.22} />
        <circle r={2.6} style={{ fill: "var(--wave-glint)" }} />
        <animateMotion dur="2.2s" repeatCount="indefinite" path={path} />
      </g>
      {/* 宽透明命中区:悬停上报;线上任意位置按下即抓较近端 */}
      <path
        d={path}
        fill="none"
        stroke="transparent"
        strokeWidth={20}
        style={{ cursor: "grab", pointerEvents: "all" }}
        onPointerEnter={() => data?.onHover?.(true)}
        onPointerLeave={() => data?.onHover?.(false)}
        onPointerDown={grabNearestEnd}
      />
      <EdgeLabelRenderer>
        {props.label && (
          <div
            className={`graph-edge-label${danger ? " danger" : ""}`}
            style={{ transform: `translate(-50%, -50%) translate(${x}px, ${y}px)` }}
          >
            {props.label as string}
          </div>
        )}
      </EdgeLabelRenderer>
    </>
  );
}

export const edgeTypes = { guard: GuardEdge };

/** 层级色带四档色(深水剧场):浪青淡染 → 浪青 → 过渡 → 梦紫,按 1-2-3-4-3-2-1 循环;
 *  列向深处推进即「浪成于微澜、渐入梦境」的波涛意象(ADR-037 §6 境二) */
const LAYER_BAND_COLORS = [
  "color-mix(in srgb, var(--wave-glint) 4.5%, transparent)",
  "color-mix(in srgb, var(--wave-glint) 7.5%, transparent)",
  "color-mix(in srgb, var(--band-sky) 8%, transparent)",
  "color-mix(in srgb, var(--dream-glint) 9%, transparent)",
];
// 层号(0 起)→ 色档:0,1,2,3,2,1,0,1,2,3,2,1…
const layerBandColor = (layer: number) =>
  LAYER_BAND_COLORS[[0, 1, 2, 3, 2, 1][layer % 6] ?? 0];

/** 层级色带:按列从左到右着色,随视口平移缩放(取 store 的 transform 同步)。 */
export function LayerBands({ layers, layerGap }: { layers: number[]; layerGap: number }) {
  const transform = useStore((s) => s.transform);
  const [tx, ty, zoom] = transform;
  return (
    <div className="graph-layerbands" aria-hidden>
      <div style={{ transform: `translate(${tx}px, ${ty}px) scale(${zoom})`, transformOrigin: "0 0" }}>
        {layers.map((l) => (
          <div
            key={l}
            className="graph-layerband"
            style={{
              left: l * layerGap - 35,
              top: -20000,
              width: layerGap,
              height: 40000,
              background: layerBandColor(l),
            }}
          />
        ))}
      </div>
    </div>
  );
}

/** 把 fitView 动作递给 Provider 外的页面层(整图入屏/单节点定位共用;
 *  nodes 指定节点子集时仅框选这些节点,如变量卡点主角头像定位剧情线卡) */
export type FitViewAction = (opts?: {
  padding?: number;
  duration?: number;
  nodes?: Array<{ id: string }>;
  maxZoom?: number;
}) => void;

export function FitViewBridge({ fitViewRef }: { fitViewRef: React.RefObject<FitViewAction | null> }) {
  const { fitView } = useReactFlow();
  useEffect(() => {
    fitViewRef.current = (opts) => {
      fitView(opts);
    };
  }, [fitView, fitViewRef]);
  return null;
}

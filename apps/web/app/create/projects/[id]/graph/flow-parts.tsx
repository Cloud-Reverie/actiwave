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
import { useEffect, useRef, useState } from "react";
import type { EdgePref } from "./layout-core";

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
      {/* sl:左出锚(选择线回跳左/同列目标);sr:右入锚(左出选择线从目标右侧进入) */}
      <Handle id="sl" type="source" position={Position.Left} />
      <Handle id="sr" type="target" position={Position.Right} />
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
      <Handle id="sr" type="target" position={Position.Right} />
      <h4>{d.title}</h4>
      {d.intent && <p>{d.intent}</p>}
      {d.missing && <p className="graph-node-warn">结局分镜不存在</p>}
    </div>
  );
}

export const nodeTypes = { start: StartNode, shot: ShotNode, ending: EndingNode };

/**
 * 自定义边:label 用 HTML overlay 渲染在连线上方。
 * 位置基准取贝塞尔曲线的**真实中点**(渲染隐形路径后用 getPointAtLength 采样,
 * 坐标均值/控制点均值对强弯曲线都会偏离曲线本体),水平直边例外(见下)。
 * 悬停(hover)上报给页面层:高亮样式(线色/粗细/箭头)统一在 edges 层注入——
 * 组件里 markerEnd 已是引擎解析后的 url(#…) 字符串,组件内改不了箭头颜色(P-25)。
 * 拖拽换出发点:按下线上任意位置抓住左端——按下瞬间锚点不动(防点击跳变),
 * 首次移动后锚点跟随鼠标在源卡「上-右-下」缘上的投影滑动(data.dragAnchor 覆盖),
 * 松手吸附到所在边并记忆;纯点击(未移动)则通知页面打开边编辑面板。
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
  const data = props.data as {
    danger?: boolean;
    dragAnchor?: { x: number; y: number; position: Position };
    onDragStart?: (side: EdgePref) => void;
    onHover?: (hovered: boolean) => void;
  };
  // 拖拽中:source 锚点被 dragAnchor 覆盖(跟随鼠标在源卡边缘滑动)
  const dragAnchor = data?.dragAnchor;
  const sx = dragAnchor ? dragAnchor.x : props.sourceX;
  const sy = dragAnchor ? dragAnchor.y : props.sourceY;
  const sPos = dragAnchor
    ? dragAnchor.position
    : props.sourceHandleId === "t"
      ? Position.Top
      : props.sourceHandleId === "b"
        ? Position.Bottom
        : props.sourceHandleId === "l" || props.sourceHandleId === "sl"
          ? Position.Left
          : Position.Right;
  /** 锚 id → 出发偏好(sl 左出锚对外的偏好值是 "l";守卫线锚 id 与偏好同名) */
  const sidePref = (): EdgePref =>
    props.sourceHandleId === "t" ? "t" : props.sourceHandleId === "b" ? "b" : props.sourceHandleId === "l" || props.sourceHandleId === "sl" ? "l" : "r";
  const [path] = getBezierPath({
    sourceX: sx,
    sourceY: sy,
    targetX: props.targetX,
    targetY: props.targetY,
    sourcePosition: sPos,
    targetPosition: props.targetPosition ?? Position.Left,
  });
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
        <circle r={6} fill="#818cf8" opacity={0.22} />
        <circle r={2.6} fill="#6366f1" />
        <animateMotion dur="2.2s" repeatCount="indefinite" path={path} />
      </g>
      {/* 宽透明命中区:悬停上报;线上任意位置按下即开始拖拽换出发点 */}
      <path
        d={path}
        fill="none"
        stroke="transparent"
        strokeWidth={20}
        style={{ cursor: "grab", pointerEvents: "all" }}
        onPointerEnter={() => data?.onHover?.(true)}
        onPointerLeave={() => data?.onHover?.(false)}
        onPointerDown={() => data?.onDragStart?.(sidePref())}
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

/** 层级色带四档色:浅绿 → 深绿 → 蔚蓝 → 深蓝,按 1-2-3-4-3-2-1 循环 */
const LAYER_BAND_COLORS = [
  "hsl(130 40% 88%)",
  "hsl(140 38% 76%)",
  "hsl(199 62% 82%)",
  "hsl(214 50% 70%)",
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

/** 把 fitView 动作递给 Provider 外的页面层(自动布局完成后整图入屏用) */
export function FitViewBridge({
  fitViewRef,
}: {
  fitViewRef: React.RefObject<((opts?: { padding?: number; duration?: number }) => void) | null>;
}) {
  const { fitView } = useReactFlow();
  useEffect(() => {
    fitViewRef.current = (opts) => {
      fitView(opts);
    };
  }, [fitView, fitViewRef]);
  return null;
}

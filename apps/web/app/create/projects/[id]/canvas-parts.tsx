"use client";

/**
 * 作品结构画布 · React Flow 节点与连线(ADR-017 画布栈栈底,ADR-060 改版)。
 * 从左到右的故事流:根基(故事设定 / 画风 / 设定集)→ 作品 → 主角 → 剧情线,底部一条玩法变量。
 * 卡片是内容层:形状与颜色取作品主题(`--sc-*` 变量 + 长卷绘制组件);单击即编辑或进入下级画布,
 * 拖动不触发(React Flow 只在没有拖动时发出 click)。
 */
import { Plaque, ScrollFrame } from "@actiwave/runtime-react/scroll";
import { BaseEdge, Handle, Position, getBezierPath, type EdgeProps, type NodeProps } from "@xyflow/react";
import type { CSSProperties } from "react";
import { CARD, type CardKind } from "./canvas-layout";

/** 卡片被单击/双击时的动作:打开编辑面板,或带着卡片位置转场进下级画布 */
export type CardActivate = (rect: DOMRect) => void;

const HANDLE: CSSProperties = { opacity: 0, width: 6, height: 6, minWidth: 0, minHeight: 0, border: 0, pointerEvents: "none" };

function Ports({ left = true, right = true }: { left?: boolean; right?: boolean }) {
  return (
    <>
      {left && <Handle id="l" type="target" position={Position.Left} style={HANDLE} />}
      {right && <Handle id="r" type="source" position={Position.Right} style={HANDLE} />}
    </>
  );
}

/** 卡片外壳:尺寸固定(与布局一致);鼠标单击由页面的 onNodeClick 统一处理,这里只管键盘 */
function Card({
  kind,
  className = "",
  label,
  onActivate,
  children,
}: {
  kind: CardKind;
  className?: string;
  label: string;
  onActivate?: CardActivate;
  children: React.ReactNode;
}) {
  const size = CARD[kind];
  return (
    <div
      className={`structure-card structure-card-${kind} ${className}`}
      style={{ width: size.w, height: size.h }}
      role={onActivate ? "button" : undefined}
      tabIndex={onActivate ? 0 : undefined}
      aria-label={label}
      title={label}
      onKeyDown={(e) => {
        if (onActivate && (e.key === "Enter" || e.key === " ")) {
          e.preventDefault();
          onActivate(e.currentTarget.getBoundingClientRect());
        }
      }}
    >
      {children}
    </div>
  );
}

/** 卡片上沿的主题名牌 */
function CardPlaque({ text, width, muted }: { text: string; width: number; muted?: boolean }) {
  const w = Math.min(width - 24, Math.max(96, text.length * 15 + 40));
  return (
    <svg className="structure-plaque" width={width} height={32} overflow="visible" aria-hidden>
      <Plaque cx={width / 2} y={3} w={w} h={26} text={text} state={muted ? "muted" : "normal"} />
    </svg>
  );
}

// ---------- 根基:故事设定 / 画风 / 设定集 ----------

export function RootNode({ data }: NodeProps) {
  const d = data as { title: string; text: string; empty: string; hint: string; onActivate?: CardActivate };
  return (
    <Card kind="root" label={d.hint} onActivate={d.onActivate}>
      <Ports left={false} />
      <CardPlaque text={d.title} width={CARD.root.w} muted={!d.text} />
      <p className={`structure-card-text${d.text ? "" : " empty"}`}>{d.text || d.empty}</p>
    </Card>
  );
}

// ---------- 作品 ----------

export function HubNode({ data }: NodeProps) {
  const d = data as { title: string; status: string; coverUrl: string | null; onActivate?: CardActivate };
  const { w } = CARD.hub;
  const box = { x: 12, y: 10, w: w - 24, h: 136 };
  return (
    <Card kind="hub" label="作品信息：单击编辑标题与简介" onActivate={d.onActivate}>
      <Ports />
      <svg width={w} height={CARD.hub.h} overflow="visible" aria-hidden>
        <ScrollFrame box={box} thumbUrl={d.coverUrl} />
        <Plaque cx={w / 2} y={box.y + box.h + 10} w={w - 28} h={30} text={d.title} fontSize={15} />
      </svg>
      <span className="structure-card-meta structure-hub-status">{d.status}</span>
    </Card>
  );
}

// ---------- 主角 ----------

export function CastNode({ data }: NodeProps) {
  const d = data as { name: string; avatarUrl: string | null; intro: string | null; onActivate?: CardActivate };
  return (
    <Card kind="cast" label={`主角 ${d.name}：单击编辑主角与剧情线`} onActivate={d.onActivate}>
      <Ports />
      <span className="structure-avatar">
        {d.avatarUrl ? (
          // eslint-disable-next-line @next/next/no-img-element -- 画布节点内小图,不走 next/image 管线
          <img src={d.avatarUrl} alt="" />
        ) : (
          <span>{d.name.slice(0, 1) || "?"}</span>
        )}
      </span>
      <span className="structure-cast-text">
        <strong>{d.name}</strong>
        {d.intro && <span>{d.intro}</span>}
      </span>
    </Card>
  );
}

/** 还没有主角时的占位卡:引导去配置开局选角 */
export function CastPlaceholderNode({ data }: NodeProps) {
  const d = data as { lineCount: number; onActivate?: CardActivate };
  return (
    <Card kind="root" className="structure-card-placeholder" label="配置主角：单击设置开局可选的主角" onActivate={d.onActivate}>
      <Ports />
      <CardPlaque text="主角" width={CARD.root.w} muted />
      <p className="structure-card-text empty">
        {d.lineCount} 条剧情线 · 还没有配置开局可选的主角，单击设置
      </p>
    </Card>
  );
}

// ---------- 剧情线 ----------

export function StorylineNode({ data }: NodeProps) {
  const d = data as { title: string; shots: number; endings: number; thumbUrl: string | null; onActivate?: CardActivate };
  const { w } = CARD.line;
  const box = { x: 10, y: 8, w: w - 20, h: 102 };
  return (
    <Card kind="line" label={`剧情线 ${d.title}：单击进入分支图`} onActivate={d.onActivate}>
      <Ports right={false} />
      <svg width={w} height={CARD.line.h} overflow="visible" aria-hidden>
        <ScrollFrame box={box} thumbUrl={d.thumbUrl} state={d.thumbUrl ? "normal" : "missing"} />
        <Plaque cx={w / 2} y={box.y + box.h - 6} w={w - 36} h={26} text={d.title} />
      </svg>
      <span className="structure-card-meta structure-line-meta">
        {d.shots > 0 ? `${d.shots} 个分镜 · ${d.endings} 个结局` : "还没有分镜"}
      </span>
    </Card>
  );
}

// ---------- 玩法变量 ----------

export interface VarChipView {
  id: string;
  key: string;
  type: string;
  entity: boolean;
  entityCount: number;
  /** 引用它的剧情线名 */
  lines: string[];
  declId: string;
}

export function VarsNode({ data }: NodeProps) {
  const d = data as { width: number; chips: VarChipView[]; onList?: () => void; onEdit?: (declId: string | null) => void };
  return (
    <div className="structure-vars nodrag" style={{ width: d.width }}>
      <div className="structure-vars-head">
        <button type="button" className="structure-vars-title" onClick={() => d.onList?.()} title="管理全部变量">
          玩法变量 · {d.chips.length}
        </button>
        <span>记录信任、线索与选择的后果，供分支条件与选项效果使用</span>
        <button type="button" className="structure-vars-add" onClick={() => d.onEdit?.(null)}>
          ＋ 变量
        </button>
      </div>
      {d.chips.length > 0 ? (
        <ul className="structure-vars-list">
          {d.chips.map((c) => (
            <li key={c.id}>
              <button
                type="button"
                className={`structure-var${c.entity ? " entity" : ""}`}
                onClick={() => d.onEdit?.(c.declId)}
                title={c.lines.length ? `用在：${c.lines.join("、")}` : "还没有分支条件或选项用到它"}
              >
                <strong>{c.key}</strong>
                {c.entity && c.entityCount > 1 && <span className="structure-var-mult">×{c.entityCount}</span>}
                <span>{c.type}</span>
                <span className={c.lines.length ? "" : "unused"}>{c.lines.length ? `${c.lines.length} 条线` : "未使用"}</span>
              </button>
            </li>
          ))}
        </ul>
      ) : (
        <p className="structure-vars-empty">还没有变量。需要记录信任、线索或不同选择的后果时添加。</p>
      )}
    </div>
  );
}

export const nodeTypes = {
  root: RootNode,
  hub: HubNode,
  cast: CastNode,
  castPlaceholder: CastPlaceholderNode,
  storyline: StorylineNode,
  vars: VarsNode,
};

// ---------- 连线 ----------

/** 主题主色的连线;`data.muted` 为虚线闲置色(未绑定主角的剧情线等)。光珠沿线流向下游。 */
export function TrackEdge(props: EdgeProps) {
  const [path] = getBezierPath({
    sourceX: props.sourceX,
    sourceY: props.sourceY,
    targetX: props.targetX,
    targetY: props.targetY,
    sourcePosition: props.sourcePosition,
    targetPosition: props.targetPosition,
  });
  const muted = Boolean((props.data as { muted?: boolean } | undefined)?.muted);
  return (
    <>
      <BaseEdge
        id={props.id}
        path={path}
        style={{
          stroke: muted ? "var(--sc-idle)" : "var(--sc-primary)",
          strokeWidth: muted ? 1.5 : 2,
          strokeDasharray: muted ? "5 5" : undefined,
          opacity: muted ? 0.8 : 0.85,
        }}
      />
      {!muted && (
        <g className="structure-orb" pointerEvents="none">
          <circle r={5} style={{ fill: "var(--sc-primary-bright)" }} opacity={0.25} />
          <circle r={2.4} style={{ fill: "var(--sc-track-core)" }} />
          <animateMotion dur="2.6s" repeatCount="indefinite" path={path} />
        </g>
      )}
    </>
  );
}

export const structureEdgeTypes = { track: TrackEdge };

/**
 * 流光边(设定集画布、分镜画布沿用):底线之上一颗辉光光珠,沿路径从起点滚向终点(原生 SMIL,零 JS)。
 */
export function FlowEdge(props: EdgeProps) {
  const [path] = getBezierPath({
    sourceX: props.sourceX,
    sourceY: props.sourceY,
    targetX: props.targetX,
    targetY: props.targetY,
    sourcePosition: props.sourcePosition,
    targetPosition: props.targetPosition,
  });
  return (
    <>
      <BaseEdge id={props.id} path={path} style={props.style} markerEnd={props.markerEnd} />
      <g className="canvas-flow-orb" pointerEvents="none">
        <circle r={6} style={{ fill: "var(--sky-glint)" }} opacity={0.22} />
        <circle r={2.6} style={{ fill: "var(--wave-glint)" }} />
        <animateMotion dur="2.2s" repeatCount="indefinite" path={path} />
      </g>
    </>
  );
}

export const edgeTypes = { flow: FlowEdge };

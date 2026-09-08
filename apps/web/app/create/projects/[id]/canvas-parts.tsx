"use client";

/**
 * 作品画布 · React Flow 节点组件层(ADR-017 画布栈栈底)。
 * 卡型:hub(作品)/ premise / style / vars(总述)/ var(单个变量,带引用数徽标)
 *      / entry(codex、graph 两个入口卡)。双击卡片 → 右侧 SideSheet 编辑;
 *  graph 入口卡双击 → 方向感知转场下钻分支图画布。
 */
import { BaseEdge, Handle, Position, getBezierPath, type EdgeProps, type NodeProps } from "@xyflow/react";

/**
 * 流光边:底线之上一颗辉光光珠,SVG animateMotion 沿路径从起点滚向终点(原生 SMIL,零 JS)。
 * 外圈淡光晕 + 内核亮点;路径方向即连线方向(汇向作品卡/变量总述卡)。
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
        <circle r={6} fill="#818cf8" opacity={0.22} />
        <circle r={2.6} fill="#6366f1" />
        <animateMotion dur="2.2s" repeatCount="indefinite" path={path} />
      </g>
    </>
  );
}

export const edgeTypes = { flow: FlowEdge };

/** 作品中心卡:标题 + 状态徽标;双击编辑标题/简介。
 *  连线方向:四周卡片连向本卡(target in-*),主角链从本卡发出(source out-*)。 */
export function HubNode({ data }: NodeProps) {
  const d = data as { title: string; status: string; onEdit?: () => void };
  return (
    <div
      className="canvas-node hub"
      onDoubleClick={() => d.onEdit?.()}
      title="双击编辑作品信息"
    >
      <Handle id="in-l" type="target" position={Position.Left} />
      <Handle id="in-r" type="target" position={Position.Right} />
      <Handle id="in-b" type="target" position={Position.Bottom} />
      <Handle id="out-l" type="source" position={Position.Left} style={{ top: "70%" }} />
      <Handle id="out-b" type="source" position={Position.Bottom} style={{ left: "70%" }} />
      <span className="canvas-node-kind">作品</span>
      <h3>{d.title}</h3>
      <p className="canvas-node-meta">{d.status}</p>
    </div>
  );
}

/** 长文本信息卡(premise 叙事根 / style 画风):标题 + 摘要;发出边连向作品卡 */
export function InfoNode({ data }: NodeProps) {
  const d = data as { title: string; text: string; empty: string; onEdit?: () => void };
  return (
    <div className="canvas-node info" onDoubleClick={() => d.onEdit?.()} title="双击编辑">
      <Handle id="r" type="source" position={Position.Right} />
      <span className="canvas-node-kind">{d.title}</span>
      <p className="canvas-node-body">{d.text ? d.text : <em>{d.empty}</em>}</p>
    </div>
  );
}

/** 变量总述卡:向左发边连作品卡,向右接收变量子卡;双击开变量管理面板 */
export function VarsNode({ data }: NodeProps) {
  const d = data as { count: number; onEdit?: () => void };
  return (
    <div className="canvas-node info vars" onDoubleClick={() => d.onEdit?.()} title="双击管理变量">
      <Handle id="l" type="source" position={Position.Left} />
      <Handle id="r" type="target" position={Position.Right} />
      <span className="canvas-node-kind">变量</span>
      <p className="canvas-node-body">{d.count > 0 ? `${d.count} 个玩法变量` : <em>尚未声明变量</em>}</p>
    </div>
  );
}

/** 单个变量卡:key + 类型/初值 + 引用数徽标;发出边连变量总述卡;双击编辑该变量 */
export function VarNode({ data }: NodeProps) {
  const d = data as {
    varKey: string;
    type: string;
    initial: string;
    usage: number;
    onEdit?: () => void;
  };
  return (
    <div className="canvas-node var" onDoubleClick={() => d.onEdit?.()} title="双击编辑变量">
      <Handle id="l" type="source" position={Position.Left} />
      <div className="canvas-var-head">
        <span className="canvas-var-key">{d.varKey}</span>
        <span className={`canvas-usage-badge${d.usage > 0 ? "" : " zero"}`} title="被守卫/效果引用的次数">
          {d.usage} 引用
        </span>
      </div>
      <p className="canvas-node-meta">
        {d.type} · 初值 {d.initial}
      </p>
    </div>
  );
}

/** 入口卡(codex 设定集):发出边连作品卡;
 *  双击 codex 下钻设定集画布(方向感知转场) */
export function EntryNode({ data }: NodeProps) {
  const d = data as {
    icon: string;
    title: string;
    subtitle: string;
    onOpen?: (rect: DOMRect) => void;
    onEdit?: () => void;
    placeholder?: boolean;
  };
  const bottom = d.title === "设定集";
  return (
    <div
      className={`canvas-node entry${d.placeholder ? " placeholder" : ""}`}
      onDoubleClick={(e) =>
        d.placeholder ? d.onEdit?.() : d.onOpen?.(e.currentTarget.getBoundingClientRect())
      }
      title={d.placeholder ? "即将上线" : "双击进入"}
    >
      <Handle id={bottom ? "t" : "l"} type="source" position={bottom ? Position.Top : Position.Left} />
      <span className="canvas-node-icon">{d.icon}</span>
      <h4>{d.title}</h4>
      <p className="canvas-node-meta">{d.subtitle}</p>
    </div>
  );
}

/** 主角集卡:开局选角(ADR-028 主角集改造)。接收 hub 的边,向角色行卡发出;
 *  双击开 SideSheet 编辑(prompt + 候选行绑定)。 */
export function CastNode({ data }: NodeProps) {
  const d = data as { title: string; subtitle: string; onEdit?: () => void };
  return (
    <div className="canvas-node entry cast" onDoubleClick={() => d.onEdit?.()} title="双击编辑主角集">
      <Handle id="t" type="target" position={Position.Top} />
      <Handle id="b" type="source" position={Position.Bottom} />
      <span className="canvas-node-icon">👥</span>
      <h4>{d.title}</h4>
      <p className="canvas-node-meta">{d.subtitle}</p>
    </div>
  );
}

/** 角色行卡:头像特写 + 角色名 + 简介(候选行);接收主角集的边,发往绑定的剧情线卡;
 *  双击开 SideSheet 编辑绑定。 */
export function CastRowNode({ data }: NodeProps) {
  const d = data as {
    name: string;
    avatarUrl: string | null;
    intro: string;
    lineTitle: string | null;
    onEdit?: () => void;
  };
  return (
    <div className="canvas-node cast-row" onDoubleClick={() => d.onEdit?.()} title="双击编辑主角集">
      <Handle id="t" type="target" position={Position.Top} />
      <Handle id="r" type="source" position={Position.Right} />
      <div className="canvas-cast-head">
        {d.avatarUrl ? (
          // eslint-disable-next-line @next/next/no-img-element -- 画布节点内小图,canvas 卡片不走 next/image 管线
          <img className="canvas-cast-avatar" src={d.avatarUrl} alt={d.name} />
        ) : (
          <span className="canvas-cast-avatar placeholder">{d.name.slice(0, 1) || "?"}</span>
        )}
        <div className="canvas-cast-text">
          <span className="canvas-cast-name">{d.name}</span>
          <span className="canvas-cast-line">{d.lineTitle ?? "未绑定剧情线"}</span>
        </div>
      </div>
      {d.intro && <p className="canvas-node-meta">{d.intro}</p>}
    </div>
  );
}

/** 剧情线卡:一条视角一张(接角色行卡的边;未被绑定的线无上游);双击进该线分支图。 */
export function StorylineNode({ data }: NodeProps) {
  const d = data as {
    title: string;
    shotHint: string;
    onOpen?: (rect: DOMRect) => void;
  };
  return (
    <div
      className="canvas-node storyline"
      onDoubleClick={(e) => d.onOpen?.(e.currentTarget.getBoundingClientRect())}
      title="双击进入该剧情线分支图"
    >
      <Handle id="l" type="target" position={Position.Left} />
      <span className="canvas-node-icon">🧭</span>
      <h4>{d.title}</h4>
      <p className="canvas-node-meta">{d.shotHint}</p>
    </div>
  );
}

export const nodeTypes = {
  hub: HubNode,
  info: InfoNode,
  vars: VarsNode,
  var: VarNode,
  entry: EntryNode,
  cast: CastNode,
  castRow: CastRowNode,
  storyline: StorylineNode,
};

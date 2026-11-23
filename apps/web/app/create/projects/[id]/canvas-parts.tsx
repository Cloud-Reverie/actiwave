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
        <circle r={6} style={{ fill: "var(--sky-glint)" }} opacity={0.22} />
        <circle r={2.6} style={{ fill: "var(--wave-glint)" }} />
        <animateMotion dur="2.2s" repeatCount="indefinite" path={path} />
      </g>
    </>
  );
}

export const edgeTypes = { flow: FlowEdge };

/** 作品中心卡:标题 + 状态徽标;双击编辑标题/简介。
 *  连线方向:四向接收(上叙事根/画风、下设定集、左变量),向右发出主角链。 */
export function HubNode({ data }: NodeProps) {
  const d = data as { title: string; status: string; onEdit?: () => void };
  return (
    <div
      className="canvas-node hub"
      onDoubleClick={() => d.onEdit?.()}
      title="双击编辑作品信息"
    >
      <Handle id="in-t" type="target" position={Position.Top} />
      <Handle id="in-b" type="target" position={Position.Bottom} />
      <Handle id="in-l" type="target" position={Position.Left} />
      <Handle id="in-r" type="target" position={Position.Right} />
      <Handle id="out-r" type="source" position={Position.Right} style={{ top: "72%" }} />
      <span className="canvas-node-kind">作品</span>
      <h3>{d.title}</h3>
      <p className="canvas-node-meta">{d.status}</p>
    </div>
  );
}

/** 长文本信息卡(premise 叙事根 / style 画风):标题 + 摘要;底部发边连向作品卡(上方) */
export function InfoNode({ data }: NodeProps) {
  const d = data as { title: string; text: string; empty: string; onEdit?: () => void };
  return (
    <div className="canvas-node info" onDoubleClick={() => d.onEdit?.()} title="双击编辑">
      <Handle id="b" type="source" position={Position.Bottom} />
      <span className="canvas-node-kind">{d.title}</span>
      <p className="canvas-node-body">{d.text ? d.text : <em>{d.empty}</em>}</p>
    </div>
  );
}

/** 变量总述卡(作品卡左侧):向右发边连作品卡,向左接收变量子卡;双击开变量管理面板 */
export function VarsNode({ data }: NodeProps) {
  const d = data as { count: number; onEdit?: () => void };
  return (
    <div className="canvas-node info vars" onDoubleClick={() => d.onEdit?.()} title="双击管理变量">
      <Handle id="r" type="source" position={Position.Right} />
      <Handle id="l" type="target" position={Position.Left} />
      <span className="canvas-node-kind">变量</span>
      <p className="canvas-node-body">{d.count > 0 ? `${d.count} 个玩法变量` : <em>尚未声明变量</em>}</p>
    </div>
  );
}

/** 单个变量卡(变量总述卡左侧):三行——名+类型 / 初值+范围 / 引用它的线(主角头像小卡,
 *  超过每行上限自动换行,点击定位画布上该主角的剧情线卡);实体变量与全局变量底色区分。
 *  同名实体变量合成一张组卡(×N 徽标,引用小卡为各实体按线合并)。 */
export function VarNode({ data }: NodeProps) {
  const d = data as {
    varKey: string;
    isEntity: boolean;
    entityCount: number;
    type: string;
    initial: string;
    range: string | null;
    refs: Array<{ lineSlug: string; lineTitle: string; count: number; name: string; avatarUrl: string | null }>;
    onFocusLine?: (slug: string) => void;
    onEdit?: () => void;
  };
  return (
    <div
      className={`canvas-node var${d.isEntity ? " entity" : ""}`}
      onDoubleClick={() => d.onEdit?.()}
      title="双击编辑变量"
    >
      <Handle id="r" type="source" position={Position.Right} />
      <div className="canvas-var-head">
        <span className="canvas-var-key">{d.varKey}</span>
        {d.isEntity && d.entityCount > 1 && (
          <span className="canvas-var-mult" title={`${d.entityCount} 个实体的同名变量组`}>
            ×{d.entityCount}
          </span>
        )}
        <span className="canvas-var-type">{d.type}</span>
      </div>
      <p className="canvas-node-meta">
        初值 {d.initial}
        {d.range ? ` · ${d.range}` : ""}
      </p>
      {d.refs.length > 0 && (
        <div className="canvas-var-refs">
          {d.refs.map((r) => (
            <button
              key={r.lineSlug}
              type="button"
              className="canvas-var-ref"
              title={`${r.lineTitle} · ${r.count} 处引用 · 点击定位`}
              onClick={(e) => {
                e.stopPropagation();
                d.onFocusLine?.(r.lineSlug);
              }}
              onDoubleClick={(e) => e.stopPropagation()}
            >
              {r.avatarUrl ? (
                // eslint-disable-next-line @next/next/no-img-element -- 画布节点内小图,不走 next/image 管线
                <img src={r.avatarUrl} alt={r.name} />
              ) : (
                <span className="canvas-var-ref-char">{r.name.slice(0, 1) || "?"}</span>
              )}
            </button>
          ))}
        </div>
      )}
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

/** 主角集大卡(ADR-028/039):开局选角候选内嵌为行(头像特写+名+绑定线名),
 *  接收 hub 的入边,每个主角行各自向右发出一条边连到他的剧情线卡;
 *  双击开 SideSheet 编辑(剧情线独立存在,主角行手选绑定/新建;移除主角只解绑)。 */
export function CastNode({ data }: NodeProps) {
  const d = data as {
    subtitle: string;
    rows: Array<{ name: string; avatarUrl: string | null; intro: string | null }>;
    emptyHint: string;
    onEdit?: () => void;
  };
  return (
    <div className="canvas-node cast-set" onDoubleClick={() => d.onEdit?.()} title="双击编辑主角集">
      <Handle id="l" type="target" position={Position.Left} style={{ top: 36 }} />
      <span className="canvas-node-kind">主角集</span>
      {d.rows.length === 0 ? (
        <p className="canvas-node-body">
          <em>{d.emptyHint}</em>
        </p>
      ) : (
        <ul className="canvas-cast-list">
          {d.rows.map((r, i) => (
            <li key={i} className="canvas-cast-row">
              <Handle id={`row:${i}`} type="source" position={Position.Right} />
              {r.avatarUrl ? (
                // eslint-disable-next-line @next/next/no-img-element -- 画布节点内小图,不走 next/image 管线
                <img className="canvas-cast-avatar" src={r.avatarUrl} alt={r.name} />
              ) : (
                <span className="canvas-cast-avatar placeholder">{r.name.slice(0, 1) || "?"}</span>
              )}
              <div className="canvas-cast-text">
                <span className="canvas-cast-name">{r.name}</span>
                {r.intro && (
                  <span className="canvas-cast-intro" title={r.intro}>
                    {r.intro}
                  </span>
                )}
              </div>
            </li>
          ))}
        </ul>
      )}
      <p className="canvas-node-meta">{d.subtitle}</p>
    </div>
  );
}

/** 剧情线卡:一条视角一张(接主角行的边);双击进该线分支图(线独立存在,建删/绑定在主角集面板)。 */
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
  storyline: StorylineNode,
};

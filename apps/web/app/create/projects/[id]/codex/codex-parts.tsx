"use client";

/**
 * 设定集画布 · React Flow 节点组件层(画布栈第二层,与剧情流平级)。
 * 中心设定集卡 + 实体卡(character/scene/item/custom)卫星,连向中心。
 * 卡面:资产类型/资产名称/profile(固定)+ 图/声音徽标(按需;视频未建,资产系统后接)。
 */
import { Handle, Position, type NodeProps } from "@xyflow/react";

const TYPE_LABELS: Record<string, string> = {
  character: "角色",
  scene: "场景",
  item: "物品",
  custom: "自定义",
};

export const codexTypeLabel = (type: string) => TYPE_LABELS[type] ?? type;

/** 分区布局:场景在中心上方、人物下方、物品左、其它右;返回每张卡的锚点朝向(指向中心)。
 *  卡侧:场景从底缘出线、人物从顶缘、物品从右缘、其它从左缘。 */
export const ENTITY_ZONE = {
  scene: { zone: "above" },
  character: { zone: "below" },
  item: { zone: "left" },
  custom: { zone: "right" },
} as const;

export function entityHandleOf(type: string): { id: string; position: Position } {
  if (type === "scene") return { id: "b", position: Position.Bottom };
  if (type === "character") return { id: "t", position: Position.Top };
  if (type === "item") return { id: "r", position: Position.Right };
  return { id: "l", position: Position.Left };
}

/** 中心设定集卡:实体计数;双击开「添加实体卡」面板 */
export function CodexCenterNode({ data }: NodeProps) {
  const d = data as { count: number; onEdit?: () => void };
  return (
    <div className="canvas-node hub" onDoubleClick={() => d.onEdit?.()} title="双击添加实体卡">
      <Handle id="in-t" type="target" position={Position.Top} />
      <Handle id="in-l" type="target" position={Position.Left} />
      <Handle id="in-r" type="target" position={Position.Right} />
      <Handle id="in-b" type="target" position={Position.Bottom} />
      <span className="canvas-node-icon">📖</span>
      <h3>设定集</h3>
      <p className="canvas-node-meta">{d.count > 0 ? `${d.count} 张实体卡` : "尚无实体卡"}</p>
    </div>
  );
}

/** 实体卡:类型/名称/profile 摘要 + 全槽位缩略条(ADR-025:模板槽 ∪ 已有槽,空槽虚线占位)
 *  + 媒体徽标;双击编辑,点槽位直接开对应槽的编辑面板。 */
export function EntityNode({ data }: NodeProps) {
  const d = data as {
    type: string;
    name: string;
    profile: string;
    images: number;
    audio: boolean;
    mainImage?: string | null;
    slots?: Array<{ slot: string; label: string; url: string | null }>;
    onEdit?: () => void;
    onSlotClick?: (slot: string) => void;
  };
  return (
    <div className="canvas-node entity" onDoubleClick={() => d.onEdit?.()} title="双击编辑实体卡;点击槽位缩略图换图">
      {(() => {
        const h = entityHandleOf(d.type);
        return <Handle id={h.id} type="source" position={h.position} />;
      })()}
      <div className="canvas-entity-head">
        {d.mainImage ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img className="canvas-entity-thumb" src={d.mainImage} alt={d.name} />
        ) : (
          <span className={`canvas-entity-type t-${d.type}`}>{codexTypeLabel(d.type)}</span>
        )}
        <h4>{d.name}</h4>
      </div>
      {d.slots && d.slots.length > 0 && (
        <div className="canvas-entity-slots">
          {d.slots.map((s) => (
            <button
              type="button"
              key={s.slot}
              className={`canvas-entity-slot${s.url ? "" : " empty"}`}
              title={`${s.label}${s.url ? "" : "(未设置)"}——点击在面板中换图`}
              onClick={(e) => {
                e.stopPropagation();
                d.onSlotClick?.(s.slot);
              }}
            >
              {s.url ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={s.url} alt={s.label} />
              ) : (
                <span aria-hidden>+</span>
              )}
            </button>
          ))}
        </div>
      )}
      {d.profile && <p className="canvas-node-body">{d.profile}</p>}
      <p className="canvas-entity-media">
        {d.images > 0 ? `🖼 ×${d.images}` : "🖼"}
        {d.audio ? " · 🔊" : ""}
        {d.images > 0 ? <em> 已挂视觉槽位,双击可再生成</em> : <em> 定妆/定场与声音资产生成后出现在这里</em>}
      </p>
    </div>
  );
}

export const codexNodeTypes = { codexCenter: CodexCenterNode, entity: EntityNode };

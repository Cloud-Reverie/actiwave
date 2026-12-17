"use client";

/**
 * 分镜画布上的节点卡片(第 1 期:节拍、选择、入口出口传送门、引用层)。
 * 卡片只管显示和端口;选中、打开、连线、拖动排序在页面里处理。端口 id 就是 canvas-model 里的端口 id。
 * 只读的落点(入口线落在第一拍的 entry、引用线落在拍的 mention、剧情分支判定线从最后一拍的 out 出发)不能连线。
 */
import { createContext, memo, useContext } from "react";
import { Handle, Position, type NodeProps } from "@xyflow/react";
import type { ChoiceCard, Beat } from "@actiwave/dsl";
import { formatNodeRef, type NodeRef } from "@actiwave/canvas-model";
import { firstFrameSrc } from "@/lib/video-first-frame";
import { BEAT_STATUS_LABEL, staleVoices, type BeatMedia } from "./beat-media";

/** 页面给卡片的共享信息(不放进每个节点的 data,免得函数和大对象进 React Flow 的比较) */
export interface ShotNodeEnv {
  /** 切到译文语言、预览恢复点、手机上:结构不能改(不能连线) */
  locked: boolean;
  /** 节点上有待处理问题(红点) */
  issues: ReadonlySet<string>;
  onEnterShot: (shotId: string) => void;
}
export const ShotNodeEnvContext = createContext<ShotNodeEnv>({ locked: true, issues: new Set(), onEnterShot: () => {} });

export interface BeatNodeData extends Record<string, unknown> {
  ref: NodeRef;
  beat: Beat;
  index: number;
  media?: BeatMedia;
  /** 有接在它后面的选择卡(触发口已经占了) */
  triggerUsed: boolean;
  /** 最后一拍:剧情分支的判定线从这里出去 */
  last: boolean;
}
export interface ChoiceNodeData extends Record<string, unknown> {
  ref: NodeRef;
  card: ChoiceCard;
  /** 锚定的是第几拍(1 起;锚点不在了是 0) */
  anchorIndex: number;
}
export interface PortalNodeData extends Record<string, unknown> {
  ref: NodeRef;
  title: string;
  dir: "entry" | "exit";
  thumbUrl?: string | null;
}
export interface RefNodeData extends Record<string, unknown> {
  ref: NodeRef;
  label: string;
}

const seconds = (ms: number) => `${Number((ms / 1000).toFixed(1))} 秒`;

function IssueDot({ node }: { node: NodeRef }) {
  const { issues } = useContext(ShotNodeEnvContext);
  return issues.has(formatNodeRef(node)) ? <i className="shc-issue-dot" title="有待处理的问题" aria-label="有待处理的问题" /> : null;
}

function Thumb({ media }: { media?: BeatMedia }) {
  if (media?.videoUrl) return <video className="shc-thumb" src={firstFrameSrc(media.videoUrl)} preload="metadata" muted playsInline aria-hidden />;
  if (media?.frameUrl) return <img className="shc-thumb" src={media.frameUrl} alt="" draggable={false} />;
  return <span className="shc-thumb empty" aria-hidden />;
}

export const BeatNode = memo(function BeatNode({ data, selected }: NodeProps) {
  const d = data as BeatNodeData;
  const { locked } = useContext(ShotNodeEnvContext);
  const b = d.beat;
  const voiced = b.dialogue.filter((l) => l.voice && l.voice.text === l.text).length;
  const stale = staleVoices(b);
  const status = d.media?.status ?? "none";
  return (
    <div className={`shc-node shc-beat${selected ? " selected" : ""}`} data-status={status}>
      <Handle type="target" id="entry" position={Position.Left} isConnectable={false} className="shc-anchor" />
      <header className="shc-beat-head">
        <strong>{String(d.index + 1).padStart(2, "0")}</strong>
        <span>{b.shotSize}</span>
        <span>{seconds(b.durationMs)}</span>
        <span className={`shc-chip status-${stale ? "revoice" : status}`}>{stale ? "需重新配音" : BEAT_STATUS_LABEL[status]}</span>
        <IssueDot node={d.ref} />
      </header>
      <div className="shc-beat-body">
        <Thumb media={d.media} />
        <p className={b.description ? undefined : "empty"}>{b.description || "还没写情节"}</p>
      </div>
      <footer className="shc-beat-foot">
        <span>对白 {b.dialogue.length}</span>
        {b.dialogue.length > 0 && <span>配音 {voiced}/{b.dialogue.length}</span>}
        <span>音效 {b.sfx.trim() ? 1 : 0}</span>
        {b.card && <span>题卡</span>}
      </footer>
      <Handle type="target" id="mention" position={Position.Bottom} isConnectable={false} className="shc-anchor" />
      <Handle
        type="source"
        id="trigger"
        position={Position.Right}
        isConnectable={!locked && !d.triggerUsed}
        className="shc-port port-trigger"
        title="触发：这一拍播完弹出交互（拖到选择卡上）"
      />
      <Handle
        type="source"
        id="videoOut"
        position={Position.Bottom}
        isConnectable={!locked}
        className="shc-port port-video"
        style={{ left: "auto", right: 24 }}
        title="视频：拖到选择卡的待机画面口"
      />
      {d.last && <Handle type="source" id="out" position={Position.Right} isConnectable={false} className="shc-anchor" style={{ top: "70%" }} />}
    </div>
  );
});

export const CHOICE_HEAD_H = 66;
export const CHOICE_ROW_H = 26;

export const ChoiceNode = memo(function ChoiceNode({ data, selected }: NodeProps) {
  const d = data as ChoiceNodeData;
  const { locked } = useContext(ShotNodeEnvContext);
  const c = d.card;
  return (
    <div className={`shc-node shc-choice${selected ? " selected" : ""}`}>
      <Handle type="target" id="trigger" position={Position.Left} isConnectable={!locked} className="shc-port port-trigger" style={{ top: 22 }} title="触发" />
      <Handle type="target" id="idle" position={Position.Left} isConnectable={!locked} className="shc-port port-video" style={{ top: 46 }} title="待机画面" />
      <header className="shc-choice-head">
        <span className="shc-kind">选择 · {d.anchorIndex > 0 ? `第 ${d.anchorIndex} 拍播完弹出` : "锚点不在了"}</span>
        <IssueDot node={d.ref} />
      </header>
      <p className={`shc-choice-narration${c.narration ? "" : " empty"}`}>{c.narration || "还没写弹卡叙述"}</p>
      <ol className="shc-options">
        {c.options.map((o, i) => (
          <li key={o.id} style={{ height: CHOICE_ROW_H }}>
            <span className="shc-option-no">{i + 1}</span>
            <span className="shc-option-label">{o.label}</span>
            {o.revisit && <span className="shc-option-tag">问询</span>}
            {o.condition && <span className="shc-option-tag">有条件</span>}
            <Handle
              type="source"
              id={`option:${o.id}`}
              position={Position.Right}
              isConnectable={!locked}
              className="shc-port port-story"
              style={{ top: CHOICE_HEAD_H + i * CHOICE_ROW_H + CHOICE_ROW_H / 2 }}
              title="去向：拖到出口"
            />
          </li>
        ))}
      </ol>
      {c.options.map((o, i) => (
        <Handle
          key={o.id}
          type="source"
          id={`effect:${o.id}`}
          position={Position.Bottom}
          isConnectable={false}
          className="shc-anchor"
          style={{ left: `${((i + 1) * 100) / (c.options.length + 1)}%` }}
        />
      ))}
    </div>
  );
});

export const PortalNode = memo(function PortalNode({ data, selected }: NodeProps) {
  const d = data as PortalNodeData;
  const { onEnterShot } = useContext(ShotNodeEnvContext);
  return (
    <div className={`shc-node shc-portal ${d.dir}${selected ? " selected" : ""}`}>
      {d.dir === "exit" ? (
        <Handle type="target" id="in" position={Position.Left} isConnectable={false} className="shc-anchor" />
      ) : (
        <Handle type="source" id="out" position={Position.Right} isConnectable={false} className="shc-anchor" />
      )}
      {d.thumbUrl ? <img className="shc-portal-thumb" src={d.thumbUrl} alt="" draggable={false} /> : <span className="shc-portal-thumb empty" aria-hidden />}
      <span className="shc-portal-text">
        <small>{d.dir === "entry" ? "入口" : "出口"}</small>
        <button
          type="button"
          className="shc-portal-go nodrag"
          title={`进入「${d.title}」`}
          onClick={(e) => {
            e.stopPropagation();
            onEnterShot(d.ref.id);
          }}
        >
          {d.title} ›
        </button>
      </span>
    </div>
  );
});

export const RefNode = memo(function RefNode({ data, selected }: NodeProps) {
  const d = data as RefNodeData;
  const entity = d.ref.kind === "entity";
  return (
    <div className={`shc-node shc-ref ${d.ref.kind}${selected ? " selected" : ""}`}>
      {entity ? (
        <Handle type="source" id="setting" position={Position.Top} isConnectable={false} className="shc-anchor" />
      ) : (
        <Handle type="target" id="write" position={Position.Top} isConnectable={false} className="shc-anchor" />
      )}
      <small>{entity ? "设定" : "变量"}</small>
      <span>{d.label}</span>
    </div>
  );
});

export const shotNodeTypes = { beat: BeatNode, choice: ChoiceNode, portal: PortalNode, ref: RefNode };

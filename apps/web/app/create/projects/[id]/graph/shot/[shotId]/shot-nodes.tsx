"use client";

/**
 * 分镜画布上的节点卡片:节拍、选择、入口出口传送门、引用层,以及第 2A 期的图片节点和节拍上方的三个画面口。
 * 卡片只管显示和端口;选中、打开、连线、拖动排序在页面里处理。端口 id 就是 canvas-model 里的端口 id。
 * 只读的落点(入口线落在第一拍的 entry、引用线落在拍的 mention、剧情分支判定线从最后一拍的 out 出发)不能连线。
 * 画面口按这一拍所用的模型亮灭(灰的不能新接,悬停说明原因);口上的小标签可以点开「接入」菜单,也可以直接把图片文件拖上去。
 * 第 2B 期:节拍的「指定成片」口(标签点开四个操作,MP4 文件可以直接拖上去),资产栏的视频拖到节拍卡上 = 设为指定成片;视频节点。
 */
import { createContext, memo, useContext, useState, type DragEvent } from "react";
import type { AssetFile } from "@actiwave/api";
import { Handle, Position, type NodeProps } from "@xyflow/react";
import type { ChoiceCard, Beat } from "@actiwave/dsl";
import { beatVideoState, formatNodeRef, type NodeRef } from "@actiwave/canvas-model";
import { useAssetDrop } from "@/lib/asset-drag";
import { firstFrameSrc } from "@/lib/video-first-frame";
import { BEAT_STATUS_LABEL, staleVoices, type BeatMedia } from "./beat-media";
import type { AiNodeStatus } from "./board-images";

/** 节拍的画面口:首帧、尾帧、参考图 */
export type BeatImagePort = "first" | "last" | "refs";

/** 页面给卡片的共享信息(不放进每个节点的 data,免得函数和大对象进 React Flow 的比较) */
export interface ShotNodeEnv {
  /** 切到译文语言、预览恢复点、手机上:结构不能改(不能连线) */
  locked: boolean;
  /** 节点上有待处理问题(红点) */
  issues: ReadonlySet<string>;
  onEnterShot: (shotId: string) => void;
  /** 点画面口的小标签:弹出「接入」菜单(el 是标签本身,菜单挨着它弹) */
  onPortMenu: (beatId: string, port: BeatImagePort, el: HTMLElement) => void;
  /** 把图片文件拖到画面口上:上传后建一个图片节点接上 */
  onPortFiles: (beatId: string, port: BeatImagePort, files: File[]) => void;
  /** 首尾帧与参考图二选一:换用另一边 */
  onPrefer: (beatId: string, prefer: "frames" | "refs") => void;
  /** 点「指定成片」口的标签:弹出四个操作(上传、素材库、不放视频、恢复用生成的) */
  onVideoMenu: (beatId: string, el: HTMLElement) => void;
  /** 把 MP4 文件拖到「指定成片」口上:上传后设为这一拍的指定成片 */
  onVideoFiles: (beatId: string, files: File[]) => void;
  /** 资产栏的视频拖到(或点选放到)节拍卡上:设为这一拍的指定成片 */
  onVideoAsset: (beatId: string, file: AssetFile) => void;
}
export const ShotNodeEnvContext = createContext<ShotNodeEnv>({
  locked: true,
  issues: new Set(),
  onEnterShot: () => {},
  onPortMenu: () => {},
  onPortFiles: () => {},
  onPrefer: () => {},
  onVideoMenu: () => {},
  onVideoFiles: () => {},
  onVideoAsset: () => {},
});

/** 一个画面口在卡片上的样子(由 canvas-model 的 beatPortStates 算出来) */
export interface PortView {
  enabled: boolean;
  reason?: string;
  used: number;
  limit: number;
  /** 有接着的线当前模型用不上 */
  warn: boolean;
  /** 二选一时没用的这一边 */
  idle: boolean;
}
export interface BeatPortsData {
  modelLabel?: string;
  first: PortView;
  last: PortView;
  refs: PortView;
  choose?: { current: "frames" | "refs" | undefined };
}

export interface BeatNodeData extends Record<string, unknown> {
  ref: NodeRef;
  beat: Beat;
  index: number;
  media?: BeatMedia;
  /** 有接在它后面的选择卡(触发口已经占了) */
  triggerUsed: boolean;
  /** 最后一拍:剧情分支的判定线从这里出去 */
  last: boolean;
  /** 画面口(第 2A 期) */
  ports: BeatPortsData;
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
  /** 设定有定妆照或主图:可以从它拖出画面线 */
  hasImage?: boolean;
}
export interface ImageNodeData extends Record<string, unknown> {
  ref: NodeRef;
  /** image = 上传或素材库的图;imageAi = AI 生成的图 */
  kind: "image" | "imageAi";
  label: string;
  url?: string;
  /** AI 图片节点的出图状态 */
  status?: AiNodeStatus;
  /** 没接到任何一拍(草稿) */
  draft: boolean;
}
export interface VideoNodeData extends Record<string, unknown> {
  ref: NodeRef;
  label: string;
  /** 素材库里的名字 */
  name?: string;
  url?: string;
  /** 没接到任何一拍(草稿) */
  draft: boolean;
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

const PORT_LABEL: Record<BeatImagePort, string> = { first: "首帧", last: "尾帧", refs: "参考图" };

/** 节拍上方的一个画面口:连线的落点,加一个能点、能拖文件上去的小标签 */
function ImagePort({ beatId, port, label, left, view, modelLabel }: { beatId: string; port: BeatImagePort; label: string; left: string; view: PortView; modelLabel?: string }) {
  const { locked, onPortMenu, onPortFiles } = useContext(ShotNodeEnvContext);
  const [over, setOver] = useState(false);
  const open = !locked && view.enabled;
  const count = port === "refs" && view.used > 0 ? ` ${view.used}${modelLabel && view.enabled ? `/${view.limit}` : ""}` : "";
  const title = !view.enabled
    ? `${view.reason ?? `${PORT_LABEL[port]}现在不能接`}${view.warn ? "。接着的图这个模型用不上，生成前会问你换模型还是这次不带" : ""}`
    : view.warn
      ? `${PORT_LABEL[port]}：接着的图有的这个模型用不上（${modelLabel ?? "当前模型"}最多 ${view.limit} 张），生成前会问你换模型还是这次不带`
      : view.idle
        ? `${PORT_LABEL[port]}：这个模型首尾帧和参考图只能用一边，现在用的是另一边`
        : `${PORT_LABEL[port]}：拖一张图连过来，或点这里接入；也可以把图片文件拖到这里`;
  const files = (e: DragEvent) => e.dataTransfer.types.includes("Files");
  return (
    <>
      <Handle
        type="target"
        id={port}
        position={Position.Top}
        isConnectable={open}
        className={`shc-port port-image${view.enabled ? "" : " off"}${view.warn ? " warn" : ""}${view.idle ? " idle" : ""}`}
        style={{ left }}
        title={title}
      />
      <button
        type="button"
        className={`shc-port-tag nodrag${view.enabled ? "" : " off"}${view.warn ? " warn" : ""}${view.idle ? " idle" : ""}${over ? " over" : ""}`}
        style={{ left }}
        title={title}
        disabled={!open}
        onClick={(e) => {
          e.stopPropagation();
          onPortMenu(beatId, port, e.currentTarget);
        }}
        onDragOver={(e) => {
          if (!open || !files(e)) return;
          e.preventDefault();
          setOver(true);
        }}
        onDragLeave={() => setOver(false)}
        onDrop={(e) => {
          if (!open || !files(e)) return;
          e.preventDefault();
          e.stopPropagation();
          setOver(false);
          onPortFiles(beatId, port, Array.from(e.dataTransfer.files));
        }}
      >
        {label}
        {count}
      </button>
    </>
  );
}

const VIDEO_TAG = { asset: "指定成片", generated: "成片", none: "不放视频" } as const;

/** 节拍的「指定成片」口:接一段视频,这一拍就直接播它;标签点开四个操作,MP4 文件可以直接拖上去 */
function VideoPort({ beat, left }: { beat: Beat; left: string }) {
  const { locked, onVideoMenu, onVideoFiles } = useContext(ShotNodeEnvContext);
  const [over, setOver] = useState(false);
  const state = beatVideoState(beat).kind;
  const title =
    state === "asset"
      ? "指定成片：这一拍直接播接着的视频。点这里换一段、不放视频或恢复用生成的；拔掉连线回到用生成的视频"
      : state === "none"
        ? "指定成片：这一拍不放视频。点这里上传、从素材库选，或恢复用生成的视频"
        : "指定成片：现在播这一拍最新生成好的视频。拖一个视频节点连过来、把资产栏的视频拖到节拍卡上，或点这里上传、从素材库选";
  const files = (e: DragEvent) => e.dataTransfer.types.includes("Files");
  return (
    <>
      <Handle type="target" id="video" position={Position.Top} isConnectable={!locked} className="shc-port port-video" style={{ left }} title={title} />
      <button
        type="button"
        className={`shc-port-tag video ${state} nodrag${over ? " over" : ""}`}
        style={{ left }}
        title={title}
        disabled={locked}
        onClick={(e) => {
          e.stopPropagation();
          onVideoMenu(beat.id, e.currentTarget);
        }}
        onDragOver={(e) => {
          if (locked || !files(e)) return;
          e.preventDefault();
          setOver(true);
        }}
        onDragLeave={() => setOver(false)}
        onDrop={(e) => {
          if (locked || !files(e)) return;
          e.preventDefault();
          e.stopPropagation();
          setOver(false);
          onVideoFiles(beat.id, Array.from(e.dataTransfer.files));
        }}
      >
        {VIDEO_TAG[state]}
      </button>
    </>
  );
}

/** 首尾帧和参考图都接了、模型只能用一边:参考口旁边标出用哪边,点一下换 */
function PreferPill({ beatId, current }: { beatId: string; current: "frames" | "refs" | undefined }) {
  const { locked, onPrefer } = useContext(ShotNodeEnvContext);
  const text = current === "refs" ? "用参考图" : current === "frames" ? "用首尾帧" : "还没选";
  return (
    <button
      type="button"
      className={`shc-prefer nodrag${current ? "" : " unset"}`}
      disabled={locked}
      title="这个模型首尾帧和参考图只能用一边。点一下换用另一边；还没选的，第一次生成前会问"
      onClick={(e) => {
        e.stopPropagation();
        onPrefer(beatId, current === "refs" ? "frames" : "refs");
      }}
    >
      与首尾帧二选一 · {text} ⇄
    </button>
  );
}

export const BeatNode = memo(function BeatNode({ data, selected }: NodeProps) {
  const d = data as BeatNodeData;
  const { locked, onVideoAsset } = useContext(ShotNodeEnvContext);
  const b = d.beat;
  // 资产栏的视频拖到节拍卡上(或拿起后点这里)= 设为这一拍的指定成片
  const drop = useAssetDrop("video", (file) => {
    if (!locked) onVideoAsset(b.id, file);
  });
  const voiced = b.dialogue.filter((l) => l.voice && l.voice.text === l.text).length;
  const stale = staleVoices(b);
  const status = d.media?.status ?? "none";
  return (
    <div
      className={`shc-node shc-beat${selected ? " selected" : ""}${!locked && (drop.over || drop.armed) ? " drop-video" : ""}${drop.over ? " over" : ""}`}
      data-status={status}
      {...(locked ? {} : drop.dropProps)}
      title={!locked && drop.armed ? "点这里设为这一拍的指定成片" : undefined}
    >
      {/* 主轴:左边中间接入口线和上一拍的顺序线,右边中间接下一拍(最后一拍接播完去向);触发口放在右下,不和主轴叠在一起 */}
      <Handle type="target" id="entry" position={Position.Left} isConnectable={false} className="shc-anchor" />
      <Handle type="target" id="prev" position={Position.Left} isConnectable={false} className="shc-anchor" />
      <Handle type="source" id="next" position={Position.Right} isConnectable={false} className="shc-anchor" />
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
      <ImagePort beatId={d.ref.id} port="first" label="首帧" left="14%" view={d.ports.first} modelLabel={d.ports.modelLabel} />
      <ImagePort beatId={d.ref.id} port="last" label="尾帧" left="34%" view={d.ports.last} modelLabel={d.ports.modelLabel} />
      <ImagePort beatId={d.ref.id} port="refs" label="参考" left="56%" view={d.ports.refs} modelLabel={d.ports.modelLabel} />
      <VideoPort beat={b} left="84%" />
      {d.ports.choose && <PreferPill beatId={d.ref.id} current={d.ports.choose.current} />}
      <Handle
        type="source"
        id="trigger"
        position={Position.Right}
        isConnectable={!locked && !d.triggerUsed}
        className="shc-port port-trigger"
        style={{ top: "76%" }}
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
      {d.last && <Handle type="source" id="out" position={Position.Right} isConnectable={false} className="shc-anchor" />}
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
  const { locked } = useContext(ShotNodeEnvContext);
  const entity = d.ref.kind === "entity";
  return (
    <div className={`shc-node shc-ref ${d.ref.kind}${selected ? " selected" : ""}`}>
      {entity ? (
        <Handle type="source" id="setting" position={Position.Top} isConnectable={false} className="shc-anchor" />
      ) : (
        <Handle type="target" id="write" position={Position.Top} isConnectable={false} className="shc-anchor" />
      )}
      {entity && (
        <Handle
          type="source"
          id="portrait"
          position={Position.Right}
          isConnectable={!locked && Boolean(d.hasImage)}
          className={`shc-port port-image${d.hasImage ? "" : " off"}`}
          title={d.hasImage ? "定妆照 / 定场图：拖到节拍的首帧、参考图口，或 AI 图的参考口" : "这个设定还没有图，到人物与场景页加一张"}
        />
      )}
      <small>{entity ? "设定" : "变量"}</small>
      <span>{d.label}</span>
    </div>
  );
});

const AI_STATUS_LABEL: Record<AiNodeStatus, string> = {
  empty: "还没出图",
  busy: "出图中",
  pick: "待挑",
  picked: "已挑",
  failed: "出图失败",
};

/** 图片节点:上传或素材库的图,或者 AI 生成的图(带参考口) */
export const ImageNode = memo(function ImageNode({ data, selected }: NodeProps) {
  const d = data as ImageNodeData;
  const { locked } = useContext(ShotNodeEnvContext);
  const ai = d.kind === "imageAi";
  return (
    <div className={`shc-node shc-image${ai ? " ai" : ""}${d.draft ? " draft" : ""}${selected ? " selected" : ""}`}>
      {ai && (
        <Handle type="target" id="refs" position={Position.Top} isConnectable={!locked} className="shc-port port-image" title="参考图：出这张图时参考谁（拖一张图或设定连过来）" />
      )}
      <div className="shc-image-thumb">
        {d.url ? <img src={d.url} alt="" draggable={false} /> : <span className="shc-image-empty"><em>{ai ? AI_STATUS_LABEL[d.status ?? "empty"] : "图读不到"}</em></span>}
        {ai && d.status && d.status !== "picked" && d.url && <span className={`shc-chip status-${d.status}`}>{AI_STATUS_LABEL[d.status]}</span>}
        <IssueDot node={d.ref} />
      </div>
      <footer className="shc-image-foot">
        <small>{ai ? "AI 生成" : "图片"}</small>
        <span>{d.draft ? `${d.label} · 草稿` : d.label}</span>
      </footer>
      <Handle
        type="source"
        id="image"
        position={Position.Bottom}
        isConnectable={!locked}
        className="shc-port port-image"
        title="画面：拖到节拍的首帧、尾帧、参考图口，或 AI 图的参考口"
      />
    </div>
  );
});

/** 视频节点:接在某一拍「指定成片」口上的(由拍上的 Beat.video 画出),或还没指定给哪一拍的草稿 */
export const VideoNode = memo(function VideoNode({ data, selected }: NodeProps) {
  const d = data as VideoNodeData;
  const { locked } = useContext(ShotNodeEnvContext);
  return (
    <div className={`shc-node shc-image shc-video${d.draft ? " draft" : ""}${selected ? " selected" : ""}`}>
      <div className="shc-image-thumb">
        {d.url ? (
          <video src={firstFrameSrc(d.url)} preload="metadata" muted playsInline aria-hidden />
        ) : (
          <span className="shc-image-empty">
            <em>视频读不到</em>
          </span>
        )}
        <span className="shc-video-mark" aria-hidden>
          ▶
        </span>
        <IssueDot node={d.ref} />
      </div>
      <footer className="shc-image-foot">
        <small>{d.draft ? "视频" : "指定成片"}</small>
        <span title={d.draft ? d.name : `${d.label}${d.name ? ` · ${d.name}` : ""}`}>{d.draft ? `${d.name ?? d.label} · 草稿` : (d.name ?? d.label)}</span>
      </footer>
      <Handle
        type="source"
        id="video"
        position={Position.Bottom}
        isConnectable={!locked}
        className="shc-port port-video"
        title="视频：拖到节拍的「指定成片」口，这一拍就直接播它"
      />
    </div>
  );
});

export const shotNodeTypes = { beat: BeatNode, choice: ChoiceNode, portal: PortalNode, ref: RefNode, image: ImageNode, video: VideoNode };

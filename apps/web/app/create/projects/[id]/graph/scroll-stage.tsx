"use client";

/**
 * 剧情长卷 · 舞台上的平台层部件（规格 §3.1、§3.4–§3.6）：
 * 进度岛、提示岛（未接入、走不到）、图例浮层、检查器（浮岛见 ADR-071）。
 * 都是平台层：只用平台 token，不随作品主题变化（图例里的示意图形除外，它画的是内容层）。
 */
import type { ChoiceLine, ShotSummary } from "@actiwave/api";
import type { Graph } from "@actiwave/dsl";
import type { ScrollModel } from "@actiwave/story-map";
import { conditionText } from "@actiwave/story-map";
import {
  BeatPips,
  ChoiceDotMark,
  EndingSeal,
  GateMark,
  Port,
  ScrollFrame,
  StartMark,
  TrackPath,
  type ScrollNodeStatus,
} from "@actiwave/runtime-react/scroll";
import Link from "next/link";
import { useState, type ReactNode } from "react";
import { IslandIcon } from "@/components/icons";
import { Select } from "@/components/select";

// ---------- 制作进度 ----------

export interface LineProgress {
  percent: number;
  shots: number;
  framesReady: number;
  videosReady: number;
  publishable: boolean;
}

/** 本线制作进度：拍点计分（视频 1、首帧 0.5）；里程碑按分镜计 */
export function lineProgress(graph: Graph, shots: ShotSummary[], model: ScrollModel<unknown> | null): LineProgress {
  const byId = new Map(shots.map((s) => [s.id, s]));
  const ids = [...new Set(graph.nodes.flatMap((n) => (n.kind === "start" ? [] : [n.shot])))];
  let total = 0;
  let score = 0;
  let framesReady = 0;
  let videosReady = 0;
  let missing = 0;
  for (const sid of ids) {
    const s = byId.get(sid);
    if (!s) {
      missing++;
      continue;
    }
    const beats = s.beats ?? [];
    total += beats.length;
    for (const b of beats) score += b === "video" ? 1 : b === "frame" ? 0.5 : 0;
    if (beats.length > 0 && beats.every((b) => b !== "none")) framesReady++;
    if (beats.length > 0 && beats.every((b) => b === "video")) videosReady++;
  }
  const orphans = model?.orphans.length ?? 0;
  return {
    percent: total ? Math.round((score / total) * 100) : 0,
    shots: ids.length,
    framesReady,
    videosReady,
    publishable: ids.length > 0 && videosReady === ids.length && missing === 0 && orphans === 0,
  };
}

/** 进度岛（下中）：标签 + 百分比 + 进度条 + 里程碑；作品结构画布同样用它 */
export function ProgressIsland({
  label,
  percent,
  milestones,
}: {
  label: string;
  percent: number;
  milestones: [string, boolean][];
}) {
  return (
    <div className="isl isl-progress" role="group" aria-label={label}>
      <span>
        {label} <strong>{percent}%</strong>
      </span>
      <span className="isl-progress-track" role="progressbar" aria-valuenow={percent} aria-valuemin={0} aria-valuemax={100} aria-label={label}>
        <span style={{ width: `${percent}%` }} />
      </span>
      {milestones.map(([text, done]) => (
        <span key={text} className={`isl-milestone${done ? " done" : ""}`}>
          {done ? <IslandIcon name="check" size={14} /> : <i className="isl-ring" aria-hidden />}
          {text}
          <span className="isl-sr">{done ? "（已完成）" : "（未完成）"}</span>
        </span>
      ))}
    </div>
  );
}

export function ProgressBar({ progress }: { progress: LineProgress }) {
  return (
    <ProgressIsland
      label="本线制作进度"
      percent={progress.percent}
      milestones={[
        [`首帧齐 ${progress.framesReady}/${progress.shots}`, progress.shots > 0 && progress.framesReady === progress.shots],
        [`视频齐 ${progress.videosReady}/${progress.shots}`, progress.shots > 0 && progress.videosReady === progress.shots],
        ["可发布", progress.publishable],
      ]}
    />
  );
}

// ---------- 提示岛（左下）：未接入、走不到 ----------

export function OrphanPanel({ ids, titleOf, onLocate }: { ids: string[]; titleOf: (id: string) => string; onLocate: (id: string) => void }) {
  if (!ids.length) return null;
  return (
    <div className="isl isl-notice" role="region" aria-label="未接入的分镜">
      <div className="isl-notice-head">
        <span className="isl-notice-tag">未接入</span>
        <span>{ids.length} 个</span>
      </div>
      <p>从开始走不到，从任一分镜拖一条线进来</p>
      <ul>
        {ids.map((nid) => (
          <li key={nid}>
            <button type="button" onClick={() => onLocate(nid)}>
              {titleOf(nid)}
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}

// ---------- 走不到的地方（路径表，整改计划 3.1） ----------

export function ReachPanel({
  running,
  failed,
  dirty,
  truncated,
  nodes,
  edgeCount,
  titleOf,
  onLocate,
  pathsHref,
}: {
  running: boolean;
  failed: string | null;
  dirty: boolean;
  truncated: boolean;
  nodes: string[];
  edgeCount: number;
  titleOf: (id: string) => string;
  onLocate: (id: string) => void;
  pathsHref: string;
}) {
  const link = <a href={pathsHref}>看路径表 →</a>;
  if (dirty) return null;
  if (running)
    return (
      <div className="isl isl-notice" role="status">
        <p>正在检查走不到的地方…</p>
      </div>
    );
  if (failed) return null;
  if (truncated)
    return (
      <div className="isl isl-notice">
        <p>选法超过 2000 条，画布上不标注走不到的地方。{link}</p>
      </div>
    );
  if (nodes.length === 0 && edgeCount === 0) return null;
  return (
    <div className="isl isl-notice" role="region" aria-label="走不到的地方">
      <div className="isl-notice-head">
        <span className="isl-notice-tag warn">走不到</span>
        <span>
          {nodes.length > 0 && `${nodes.length} 个分镜`}
          {nodes.length > 0 && edgeCount > 0 && "，"}
          {edgeCount > 0 && `${edgeCount} 条连线没人走过`}
        </span>
      </div>
      <p>按本线已保存的内容穷举了全部选法，玩家永远到不了这些地方。悬停虚线可看原因。{link}</p>
      {nodes.length > 0 && (
        <ul>
          {nodes.map((nid) => (
            <li key={nid}>
              <button type="button" onClick={() => onLocate(nid)}>
                {titleOf(nid)}
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

// ---------- 图例 ----------

const LEGEND_TRACK = (tier: "route" | "exit" | "idle") => ({
  id: tier,
  kind: "guard" as const,
  from: "a",
  edgeIndex: 0,
  tier,
  orphan: false,
  points: [
    { x: 4, y: 12 },
    { x: 52, y: 12 },
  ],
  path: "M 4,12 L 52,12",
});

function LegendRow({ children, label, note }: { children: ReactNode; label: string; note: string }) {
  return (
    <li>
      <svg viewBox="0 0 56 24" width="56" height="24" aria-hidden overflow="visible">
        {children}
      </svg>
      <span>
        <strong>{label}</strong>
        <small>{note}</small>
      </span>
    </li>
  );
}

export function Legend({ onClose }: { onClose: () => void }) {
  return (
    <div className="scroll-legend" role="dialog" aria-label="长卷图例">
      <header>
        <strong>长卷图例</strong>
        <button type="button" onClick={onClose} aria-label="关闭图例">
          ✕
        </button>
      </header>
      <ul>
        <LegendRow label="分镜框" note="画面为首帧；灰框 = 缺首帧">
          <ScrollFrame box={{ x: 10, y: 1, w: 36, h: 22 }} />
        </LegendRow>
        <LegendRow label="拍点" note="实心 = 视频就绪；蓝空心 = 有首帧；灰空心 = 无首帧">
          <BeatPips cx={28} y={12} beats={["video", "frame", "none"]} />
        </LegendRow>
        <LegendRow label="端口" note="轨道从这里进出；从右侧端口拖出新连线">
          <Port x={28} y={12} />
        </LegendRow>
        <LegendRow label="开始点" note="剧情入口">
          <StartMark cx={28} cy={12} r={10} />
        </LegendRow>
        <LegendRow label="路线" note="从开始到选中分镜的路径">
          <TrackPath track={LEGEND_TRACK("route")} />
        </LegendRow>
        <LegendRow label="出口" note="选中分镜的出边">
          <TrackPath track={LEGEND_TRACK("exit")} />
        </LegendRow>
        <LegendRow label="闲置" note="其余轨道">
          <TrackPath track={LEGEND_TRACK("idle")} />
        </LegendRow>
        <LegendRow label="选项点" note="分叉处；选项文字写在出去的轨道上">
          <ChoiceDotMark dot={{ node: "a", x: 28, y: 12, tier: "exit" }} r={9} />
        </LegendRow>
        <LegendRow label="条件闸" note="满足条件才走这条">
          <GateMark gate={{ edge: "a", edgeIndex: 0, x: 28, y: 12, textSide: "above", text: "", guard: { var: "x" }, tier: "exit" }} />
        </LegendRow>
        <LegendRow label="没人走过" note="任何选法都不会走这条（看路径表）">
          <g className="scroll-track unreached">
            <TrackPath track={LEGEND_TRACK("idle")} />
          </g>
        </LegendRow>
        <LegendRow label="结局章" note="灰色空心 = 缺结局画面">
          <EndingSeal cx={28} cy={12} r={9} />
        </LegendRow>
      </ul>
      <p className="scroll-legend-tips">
        右键画布添加 · 双击分镜进分镜画布 · 右键分镜编辑 · 点轨道编辑条件 · 按住轨道拖动换方位 · 悬停轨道可插入分镜 · Delete 删除
      </p>
    </div>
  );
}

// ---------- 检查器 ----------

export interface InspectorExit {
  key: string;
  kind: "choice" | "guard";
  label: string;
  target: string;
  guard?: string;
  fallback?: boolean;
}

/** 选中分镜的出口与选项（规格 §3.5）：选择卡选项在前；图边按判定顺序，首条无条件边为兜底 */
export function exitsOf(nodeId: string, graph: Graph, shotOfNode: string | undefined, choiceLines: ChoiceLine[], edgeKeys: string[], titleOf: (id: string) => string, nodeOfShot: Map<string, string>, chapterTitle?: (id: string) => string | undefined): InspectorExit[] {
  const out: InspectorExit[] = [];
  for (const line of choiceLines) {
    if (line.fromShot !== shotOfNode) continue;
    const to = nodeOfShot.get(line.toShot);
    out.push({ key: `choice:${line.optionId}`, kind: "choice", label: line.revisit ? `↺ ${line.label}（问完回来）` : line.label, target: to ? titleOf(to) : "（不在本线）" });
  }
  let fallbackSeen = false;
  graph.edges.forEach((e, i) => {
    if (e.from !== nodeId) return;
    const fallback = !e.guard && !fallbackSeen;
    if (fallback) fallbackSeen = true;
    out.push({
      key: edgeKeys[i]!,
      kind: "guard",
      label: e.label ?? "",
      target: titleOf(e.to),
      ...(e.guard ? { guard: conditionText(e.guard, chapterTitle) } : {}),
      ...(fallback ? { fallback } : {}),
    });
  });
  return out;
}

/** 检查器「出场」里的一项:本镜引用到的人物 / 场景 / 物品(数据来自 codex/appearances) */
export interface InspectorCastItem {
  slug: string;
  name: string;
  type: string;
  href: string;
}

const CAST_TYPE_ORDER = ["character", "scene", "item", "custom"];
const CAST_TYPE_LABEL: Record<string, string> = { character: "人物", scene: "场景", item: "物品", custom: "其他" };

const rank = (type: string) => {
  const i = CAST_TYPE_ORDER.indexOf(type);
  return i < 0 ? CAST_TYPE_ORDER.length : i;
};

/** 拍数与素材进度:首帧数含已出视频的拍(有视频必有首帧) */
export function beatStats(beats: readonly string[] | undefined): { total: number; frames: number; videos: number } {
  const list = beats ?? [];
  return {
    total: list.length,
    frames: list.filter((b) => b !== "none").length,
    videos: list.filter((b) => b === "video").length,
  };
}

/** 检查器里的「本章在这里结束」(ADR-097) */
export interface InspectorChapterEnd {
  on: boolean;
  /** 播完会往下走;每个选项都跳走的当不了本章结束 */
  open: boolean;
  /** 走完去哪;路线上没有下一章为 null */
  goes: string | null;
  /** 本章写了结算 */
  recap: boolean;
  /** 还有带条件的去向 */
  guarded: boolean;
  /** 本章的其它幕 */
  next: Array<{ value: string; label: string }>;
  onEnd: () => void;
  onCarryOn: (node: string) => void;
  onRoute: () => void;
}

function ChapterEndSection({ on, open, goes, recap, guarded, next, onEnd, onCarryOn, onRoute }: InspectorChapterEnd) {
  const [picking, setPicking] = useState(false);
  const link = (
    <button type="button" className="route-text-btn" onClick={onRoute}>
      去「章节路线」
    </button>
  );
  return (
    <section className="chapter-end">
      <label>
        走完这一幕，本章就结束
        <button
          type="button"
          role="switch"
          aria-checked={on && !picking}
          aria-label="走完这一幕，本章就结束"
          className="ai-switch"
          disabled={!on && !open}
          onClick={() => {
            if (!on) return onEnd();
            setPicking((v) => !v);
          }}
        >
          <span />
        </button>
      </label>
      {on && picking ? (
        next.length > 0 ? (
          <Select size="sm" value="" placeholder="那接着播哪一幕" ariaLabel="接着播本章的哪一幕" options={next} onChange={(to) => (setPicking(false), onCarryOn(to))} />
        ) : (
          <p className="muted">本章没有别的幕可接。先给这一章加一幕。</p>
        )
      ) : on ? (
        goes ? (
          <p>
            {recap ? "玩家先看本章结算，再" : "玩家"}
            {goes}。{guarded && "带条件的去向满足时，还是先走那条。"}下一章去哪，在「章节路线」里接。{link}
          </p>
        ) : (
          <p className="bad">路线上没有接在本章后面的章，玩家走到这里就停住了。{link}</p>
        )
      ) : open ? (
        <p className="muted">打开以后，这一幕无条件的去向会去掉，走完由章节路线决定去哪。</p>
      ) : (
        <p className="muted">这一幕的每个选项都直接跳走了，不会走到本章结束。</p>
      )}
    </section>
  );
}

export function ScrollInspector({ index, kind, shot, status, exits, cast, chapterEnd, onOpen, onEdit, onEditExit, onClose }: {
  index: number;
  kind: "shot" | "ending";
  shot: ShotSummary | undefined;
  status: ScrollNodeStatus | undefined;
  exits: InspectorExit[];
  /** 本镜出场的设定(按人物、场景、物品排);undefined = 还在取 */
  cast: InspectorCastItem[] | undefined;
  /** 打开了章节路线、并且不是结局时才有 */
  chapterEnd?: InspectorChapterEnd;
  onOpen: () => void;
  onEdit: () => void;
  onEditExit: (key: string) => void;
  onClose: () => void;
}) {
  const [imgFailed, setImgFailed] = useState(false);
  const thumb = !imgFailed ? status?.thumbUrl : null;
  const stats = beatStats(shot?.beats ?? status?.beats);
  const orderedCast = cast ? [...cast].sort((a, b) => rank(a.type) - rank(b.type)) : undefined;
  return (
    <aside className="scroll-inspector" aria-label="分镜检查器">
      <header>
        <div>
          <span className="eyebrow">
            {kind === "ending" ? "结局" : `分镜 ${String(index).padStart(2, "0")}`} · {kind === "ending" ? "终点" : `${exits.length} 个出口`}
          </span>
          <h3>{shot?.title ?? "分镜不存在"}</h3>
        </div>
        <button type="button" className="scroll-inspector-close" onClick={onClose} aria-label="关闭检查器">
          ✕
        </button>
      </header>
      <div className="scroll-inspector-thumb">
        {thumb ? <img src={thumb} alt="" onError={() => setImgFailed(true)} /> : <span>{kind === "ending" ? "缺结局画面" : "缺首帧"}</span>}
        <button type="button" className="graph-btn" onClick={onOpen}>
          {thumb ? "更换首帧" : "去生成首帧"}
        </button>
      </div>
      {shot && (
        <dl className="scroll-inspector-stats" aria-label="分镜概况">
          <div>
            <dt>拍</dt>
            <dd>{stats.total}</dd>
          </div>
          <div>
            <dt>首帧</dt>
            <dd>
              {stats.frames}
              <small>/{stats.total}</small>
            </dd>
          </div>
          <div>
            <dt>视频</dt>
            <dd>
              {stats.videos}
              <small>/{stats.total}</small>
            </dd>
          </div>
          <div>
            <dt>选择卡</dt>
            <dd>{shot.choices ?? 0}</dd>
          </div>
        </dl>
      )}
      {chapterEnd && <ChapterEndSection {...chapterEnd} />}
      <section>
        <h4>导演意图</h4>
        <p className={shot?.intent ? "" : "muted"}>{shot?.intent || "还没有写导演意图"}</p>
      </section>
      {shot && (
        <section>
          <h4>出场{orderedCast && orderedCast.length > 0 ? ` · ${orderedCast.length}` : ""}</h4>
          {orderedCast === undefined ? (
            <p className="muted">读取中…</p>
          ) : orderedCast.length === 0 ? (
            <p className="muted">还没有提到人物或场景：在分镜画布里用 @ 引用设定</p>
          ) : (
            <ul className="scroll-cast">
              {orderedCast.map((c) => (
                <li key={c.slug}>
                  <Link href={c.href} className={`scroll-cast-chip type-${c.type}`} title={`在人物与场景里查看${c.name}`}>
                    <em>{CAST_TYPE_LABEL[c.type] ?? c.type}</em>
                    {c.name}
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </section>
      )}
      {kind === "shot" && (
        <section>
          <h4>出口与选项</h4>
          {exits.length === 0 ? (
            <p className="muted">{chapterEnd?.on ? "没有自己的去向，走完由章节路线决定去哪" : "还没有出口：从右侧端口拖一条线到下一个分镜"}</p>
          ) : (
            <ul className="scroll-exits">
              {exits.map((x) => (
                <li key={x.key}>
                  <button type="button" disabled={x.kind === "choice"} onClick={() => onEditExit(x.key)} title={x.kind === "choice" ? "选项在分镜画布的选择卡里编辑" : "编辑这条出口"}>
                    <span className="scroll-exit-dot" aria-hidden />
                    <span className="scroll-exit-main">
                      <span className="scroll-exit-label">
                        {x.label || (x.fallback ? "（继续）" : "（无选项文字）")}
                        {x.kind === "choice" && <em>选项</em>}
                        {x.fallback && <em>兜底</em>}
                      </span>
                      {x.guard && <span className="scroll-exit-guard">{x.guard}</span>}
                    </span>
                    <span className="scroll-exit-target">→ {x.target}</span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </section>
      )}
      <footer>
        <button type="button" className="graph-btn" onClick={onEdit}>
          编辑信息
        </button>
        <button type="button" className="scroll-primary" onClick={onOpen}>
          进入分镜画布
        </button>
      </footer>
    </aside>
  );
}

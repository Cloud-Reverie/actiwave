"use client";
/**
 * 首帧墙(整改计划 1.2,ADR-054):把全部拍的首帧铺开,先审首帧、再放行视频。
 * - 勾选多拍后「生成首帧」或「放行视频」,走批量受理接口:整批成功或整批拒绝(预算按整批预检)。
 * - 重做只新增任务,旧首帧与旧视频保留到新结果出来,线上作品不受影响。
 * - 改提示词、换参考图仍在分镜页的单拍弹层里做;这里只负责铺开、挑选、放行。
 * - 多候选(整改计划 3.3):一次每拍出 1～4 张,点缩略图挑一张即采纳;没挑中的留在任务队列,随时可以改挑。
 */
import { use, useMemo, useState } from "react";
import Link from "next/link";
import { useCreatorAssetBatch, useCreatorFrameWall, useCreatorPickFrame } from "@actiwave/api/react";
import type { FrameWallAsset, FrameWallItem } from "@actiwave/api";
import { Loading } from "@/components/loading";
import { Modal } from "@/components/modal";
import { ProjectNavigation } from "@/components/project-navigation";
import { WorkEyebrow } from "@/components/work-eyebrow";

type Filter = "all" | "no-frame" | "pick" | "review" | "video-busy" | "video-done" | "failed";

const FILTERS: { key: Filter; label: string }[] = [
  { key: "all", label: "全部" },
  { key: "no-frame", label: "缺首帧" },
  { key: "pick", label: "待挑选" },
  { key: "review", label: "待审" },
  { key: "video-busy", label: "视频生成中" },
  { key: "video-done", label: "视频已完成" },
  { key: "failed", label: "失败" },
];

const busy = (s?: string) => s === "pending" || s === "generating";
const keyOf = (i: { shotId: string; beatId: string }) => `${i.shotId}/${i.beatId}`;

/** 最新一轮里还有候选在生成 */
const frameBusy = (i: FrameWallItem) => busy(i.frame?.status) || i.candidates.some((c) => busy(c.status));
/** 最新一轮出了多张、一张都还没挑 */
const needsPick = (i: FrameWallItem) =>
  i.candidates.filter((c) => c.status === "ready").length > 1 && !i.candidates.some((c) => c.adopted);

function stageOf(i: FrameWallItem): Exclude<Filter, "all"> {
  if (i.video?.status === "failed" || (i.frame?.status === "failed" && !i.candidates.some((c) => c.status !== "failed"))) return "failed";
  // 待挑选优先于视频状态:已有视频的拍重做首帧后,新候选要能在「待挑选」里找到
  if (needsPick(i)) return "pick";
  if (busy(i.video?.status)) return "video-busy";
  if (i.video?.status === "ready") return "video-done";
  if (i.chosenFrame) return "review";
  return "no-frame";
}

/** 能否生成首帧:有分镜提示词,且当前没有进行中的首帧任务 */
const canFrame = (i: FrameWallItem) => !!i.shotPrompt && !frameBusy(i);
/** 能否放行视频:有当前首帧、有运动提示词且不超 2000 字、没有进行中的视频任务 */
const canVideo = (i: FrameWallItem) =>
  !!i.chosenFrame && !!i.motionPrompt && i.motionPrompt.length <= 2000 && !busy(i.video?.status);

/** 单拍按钮为什么是灰的(一行说明,UI 巡检 2026-12):先说首帧,首帧就绪后说视频 */
function blockedReason(i: FrameWallItem): string | null {
  if (!i.chosenFrame) {
    if (!i.shotPrompt) return "先在分镜里写好这一拍的分镜提示词，才能生成首帧";
    if (frameBusy(i)) return "首帧生成中，好了再挑";
    return null;
  }
  if (busy(i.video?.status)) return "视频生成中";
  if (!i.motionPrompt) return "先在分镜里写好运动提示词，才能放行视频";
  if (i.motionPrompt.length > 2000) return "运动提示词超过 2000 字，删短一些才能放行视频";
  return null;
}

/** 单张首帧的参考价(shot.beat.frame 定价 25 毫元/张);以实际路由定价为准 */
const FRAME_PRICE_YUAN = 0.025;

export default function FrameWallPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const wall = useCreatorFrameWall(id);
  const batch = useCreatorAssetBatch(id);
  const pick = useCreatorPickFrame(id);
  const [candidates, setCandidates] = useState(2);
  const [filter, setFilter] = useState<Filter>("all");
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [confirm, setConfirm] = useState<{ kind: "frame" | "video"; items: FrameWallItem[] } | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const items = wall.data?.items ?? [];
  const unreadable = wall.data?.unreadable ?? [];
  const counts = useMemo(() => {
    const c: Record<Filter, number> = { all: items.length, "no-frame": 0, pick: 0, review: 0, "video-busy": 0, "video-done": 0, failed: 0 };
    for (const i of items) c[stageOf(i)]++;
    return c;
  }, [items]);
  const visible = items.filter((i) => filter === "all" || stageOf(i) === filter);
  const groups = useMemo(() => {
    const out: { shotId: string; title: string; items: FrameWallItem[] }[] = [];
    for (const i of visible) {
      const last = out[out.length - 1];
      if (last?.shotId === i.shotId) last.items.push(i);
      else out.push({ shotId: i.shotId, title: i.shotTitle ?? i.shotId, items: [i] });
    }
    return out;
  }, [visible]);
  const selected = items.filter((i) => picked.has(keyOf(i)));
  const frameTargets = selected.filter(canFrame);
  const videoTargets = selected.filter(canVideo);

  const toggle = (i: FrameWallItem) =>
    setPicked((s) => {
      const n = new Set(s);
      if (n.has(keyOf(i))) n.delete(keyOf(i));
      else n.add(keyOf(i));
      return n;
    });
  const allVisiblePicked = visible.length > 0 && visible.every((i) => picked.has(keyOf(i)));
  const toggleAll = () =>
    setPicked((s) => {
      const n = new Set(s);
      for (const i of visible) {
        if (allVisiblePicked) n.delete(keyOf(i));
        else n.add(keyOf(i));
      }
      return n;
    });

  const submit = async (kind: "frame" | "video", targets: FrameWallItem[]) => {
    setNotice(null);
    try {
      const res = await batch.mutateAsync({
        idempotencyKey: crypto.randomUUID(),
        kind,
        ...(kind === "frame" ? { candidates } : {}),
        items: targets.map((t) => ({ shotId: t.shotId, beatId: t.beatId })),
      });
      setNotice(
        kind === "frame" && candidates > 1
          ? `已受理 ${targets.length} 拍、共 ${res.accepted.length} 张首帧候选，出图后在卡片下方点一张采纳。`
          : `已受理 ${targets.length} 拍的${kind === "frame" ? "首帧" : "视频"}生成，完成后这里会自动刷新。`,
      );
      setPicked((s) => {
        const n = new Set(s);
        for (const t of targets) n.delete(keyOf(t));
        return n;
      });
    } catch {
      /* 错误信息由 batch.error 显示 */
    } finally {
      setConfirm(null);
    }
  };

  if (wall.isLoading) return <Loading />;
  if (!wall.data)
    return (
      <div className="list-state" role="alert">
        <h1>首帧墙暂时无法读取</h1>
        <p>{wall.error?.message ?? "作品不存在或无权访问。"}</p>
        <button type="button" className="btn btn-secondary" onClick={() => wall.refetch()}>
          重试
        </button>
      </div>
    );

  const base = `/create/projects/${id}`;
  return (
    <main className="page frame-wall-page">
      <div className="page-heading">
        <div>
          <WorkEyebrow projectId={id} />
          <h1>首帧墙</h1>
          <p>先把每一拍的首帧铺开审一遍，满意的再放行生成视频，废片在首帧阶段就拦下。</p>
        </div>
      </div>
      <ProjectNavigation id={id} active="frames" />

      <div className="frame-wall-toolbar">
        <div className="frame-wall-filters" role="tablist" aria-label="按状态筛选">
          {FILTERS.map((f) => (
            <button
              key={f.key}
              type="button"
              role="tab"
              aria-selected={filter === f.key}
              className={`frame-wall-filter${filter === f.key ? " active" : ""}`}
              onClick={() => setFilter(f.key)}
            >
              {f.label}
              <span className="frame-wall-count">{counts[f.key]}</span>
            </button>
          ))}
        </div>
        <div className="frame-wall-actions">
          <label className="frame-wall-pickall">
            <input type="checkbox" checked={allVisiblePicked} onChange={toggleAll} disabled={visible.length === 0} />
            全选当前筛选
          </label>
          <button
            type="button"
            className="btn btn-secondary"
            disabled={frameTargets.length === 0 || batch.isPending}
            title={selected.length > frameTargets.length ? "缺分镜提示词或首帧生成中的拍会被跳过" : undefined}
            onClick={() => setConfirm({ kind: "frame", items: frameTargets })}
          >
            生成首帧（{frameTargets.length}）
          </button>
          <button
            type="button"
            className="btn btn-primary"
            disabled={videoTargets.length === 0 || batch.isPending}
            title={selected.length > videoTargets.length ? "首帧未就绪、缺运动提示词或视频生成中的拍会被跳过" : undefined}
            onClick={() => setConfirm({ kind: "video", items: videoTargets })}
          >
            放行视频（{videoTargets.length}）
          </button>
        </div>
      </div>
      {selected.length === 0 && items.length > 0 && (
        <p className="frame-wall-tip">勾选卡片（或「全选当前筛选」）后，可以批量生成首帧、放行视频。</p>
      )}

      {unreadable.length > 0 && (
        <div className="form-error frame-wall-unreadable" role="alert">
          <p>有 {unreadable.length} 个分镜的内容读不过校验，没有改动它们，墙上也没有列出它们的拍。请联系管理员处理：</p>
          <ul>
            {unreadable.map((u) => (
              <li key={u.shotId}>
                {u.shotTitle ?? u.shotId}（出错位置：{u.at}）
              </li>
            ))}
          </ul>
        </div>
      )}
      {notice && <p className="frame-wall-notice" role="status">{notice}</p>}
      {batch.error && <p className="form-error" role="alert">{batch.error.message}</p>}
      {pick.error && <p className="form-error" role="alert">挑选没有成功：{pick.error.message}</p>}

      {items.length === 0 ? (
        <div className="list-state">
          <h2>还没有可以生成首帧的拍</h2>
          <p>先在剧情分支里建好分镜和拍，并在分镜页为拍生成视频提示词。</p>
          <Link className="btn btn-secondary" href={`${base}/graph`}>
            去剧情分支
          </Link>
        </div>
      ) : visible.length === 0 ? (
        <p className="frame-wall-empty">这个筛选下没有拍。</p>
      ) : (
        <div className="frame-wall-shots">
        {groups.map((g) => (
          <section key={g.shotId} className="frame-wall-shot">
            <header className="frame-wall-shot-head">
              <h2>{g.title}</h2>
              <Link href={`${base}/graph/shot/${encodeURIComponent(g.shotId)}`}>打开分镜</Link>
            </header>
            <div className="frame-wall-grid">
              {g.items.map((i) => (
                <FrameCard
                  key={keyOf(i)}
                  item={i}
                  picked={picked.has(keyOf(i))}
                  onToggle={() => toggle(i)}
                  disabled={batch.isPending}
                  picking={pick.isPending ? pick.variables : null}
                  onPick={(assetId) => pick.mutate(assetId)}
                  onFrame={() => setConfirm({ kind: "frame", items: [i] })}
                  onVideo={() => setConfirm({ kind: "video", items: [i] })}
                />
              ))}
            </div>
          </section>
        ))}
        </div>
      )}

      {confirm && (
        <Modal
          title={confirm.kind === "frame" ? "生成首帧" : "放行视频"}
          onClose={() => setConfirm(null)}
          width={440}
        >
          <p>
            {confirm.kind === "frame"
              ? `将为 ${confirm.items.length} 拍生成首帧，共 ${confirm.items.length * candidates} 张（约 ${(confirm.items.length * candidates * FRAME_PRICE_YUAN).toFixed(2)} 元）。已有首帧的拍会多出新图，旧图保留。`
              : `将为 ${confirm.items.length} 拍生成视频（共 ${confirm.items.reduce((s, i) => s + (Math.round(i.durationMs / 1000) > 6 ? 10 : 6), 0)} 秒）。已有视频的拍，旧视频保留到新视频出来。`}
          </p>
          {confirm.kind === "frame" && (
            <label className="frame-wall-candidates">
              每拍出
              <select value={candidates} onChange={(e) => setCandidates(Number(e.target.value))}>
                {[1, 2, 3, 4].map((n) => (
                  <option key={n} value={n}>
                    {n} 张
                  </option>
                ))}
              </select>
              <span className="dim">多出几张挑一张，比做出废片再重做视频便宜得多</span>
            </label>
          )}
          <p className="graph-panel-hint dim">整批一起受理：预算不够时整批都不会提交，也不会扣费。</p>
          <div className="graph-panel-actions">
            <button type="button" className="btn btn-secondary" onClick={() => setConfirm(null)}>
              取消
            </button>
            <button
              type="button"
              className="btn btn-primary"
              disabled={batch.isPending}
              onClick={() => void submit(confirm.kind, confirm.items)}
            >
              {batch.isPending ? "提交中…" : "确认提交"}
            </button>
          </div>
        </Modal>
      )}
    </main>
  );
}

function FrameCard({
  item: i,
  picked,
  onToggle,
  disabled,
  picking,
  onPick,
  onFrame,
  onVideo,
}: {
  item: FrameWallItem;
  picked: boolean;
  onToggle: () => void;
  disabled: boolean;
  picking: string | null;
  onPick: (assetId: string) => void;
  onFrame: () => void;
  onVideo: () => void;
}) {
  const frameUrl = i.chosenFrame?.url ?? null;
  // 只有一张且就是当前首帧时不必再挑;多张或最新一轮不是当前首帧时铺出缩略图
  const strip = i.candidates.length > 1 || (i.candidates.length === 1 && i.candidates[0]!.id !== i.chosenFrame?.id) ? i.candidates : [];
  const videoUrl = i.video?.status === "ready" ? i.video.url : null;
  const stage = stageOf(i);
  return (
    <article className={`frame-card${picked ? " picked" : ""}`}>
      <label className="frame-card-pick">
        <input type="checkbox" checked={picked} onChange={onToggle} aria-label={`选择第 ${i.beatIndex + 1} 拍`} />
        第 {i.beatIndex + 1} 拍 · {(i.durationMs / 1000).toFixed(1)}s
      </label>
      <div className="frame-card-media">
        {videoUrl ? (
          <video src={videoUrl} poster={frameUrl ?? undefined} controls muted playsInline preload="none" />
        ) : frameUrl ? (
          // eslint-disable-next-line @next/next/no-img-element -- 本地存储直出,非 next/image 托管
          <img src={frameUrl} alt={`第 ${i.beatIndex + 1} 拍首帧`} loading="lazy" />
        ) : (
          <span className="frame-card-placeholder">
            {frameBusy(i) ? "首帧生成中…" : i.frame?.status === "failed" ? "首帧生成失败" : i.shotPrompt ? "尚无首帧" : "缺分镜提示词"}
          </span>
        )}
        <span className={`frame-card-badge s-${stage}`}>{FILTERS.find((f) => f.key === stage)!.label}</span>
      </div>
      {strip.length > 0 && (
        <div className="frame-card-candidates" role="group" aria-label={`第 ${i.beatIndex + 1} 拍的首帧候选`}>
          {strip.map((c, k) => (
            <CandidateThumb
              key={c.id}
              c={c}
              index={k + 1}
              chosen={c.id === i.chosenFrame?.id}
              busy={picking === c.id}
              disabled={picking !== null}
              onPick={() => onPick(c.id)}
            />
          ))}
        </div>
      )}
      <p className="frame-card-desc" title={i.description}>
        <span className="frame-card-desc-label">这一拍</span>
        {i.description || "（还没有描述）"}
      </p>
      {stage === "failed" && (
        <p className="frame-card-error">{i.video?.status === "failed" ? i.video.error : i.frame?.error}</p>
      )}
      {blockedReason(i) && <p className="frame-card-hint">{blockedReason(i)}</p>}
      <div className="frame-card-actions">
        <button type="button" className="graph-btn ghost" disabled={disabled || !canFrame(i)} onClick={onFrame}>
          {i.frame ? "重做首帧" : "生成首帧"}
        </button>
        <button type="button" className="graph-btn" disabled={disabled || !canVideo(i)} onClick={onVideo}>
          {i.video ? "重做视频" : "放行视频"}
        </button>
      </div>
    </article>
  );
}

function CandidateThumb({
  c,
  index,
  chosen,
  busy: picking,
  disabled,
  onPick,
}: {
  c: FrameWallAsset;
  index: number;
  chosen: boolean;
  busy: boolean;
  disabled: boolean;
  onPick: () => void;
}) {
  if (c.status !== "ready" || !c.url)
    return (
      <span className={`frame-cand s-${c.status}`} title={c.status === "failed" ? (c.error ?? "生成失败") : "生成中"}>
        {c.status === "failed" ? "失败" : "…"}
      </span>
    );
  return (
    <button
      type="button"
      className={`frame-cand${chosen ? " chosen" : ""}`}
      aria-pressed={chosen}
      disabled={disabled || chosen}
      title={chosen ? `候选 ${index}：当前首帧，视频按它生成` : `候选 ${index}：点一下采纳为首帧`}
      onClick={onPick}
    >
      {/* eslint-disable-next-line @next/next/no-img-element -- 本地存储直出,非 next/image 托管 */}
      <img src={c.url} alt={`候选 ${index}`} loading="lazy" />
      {chosen && <span className="frame-cand-mark">当前</span>}
      {picking && <span className="frame-cand-mark">采纳中…</span>}
    </button>
  );
}

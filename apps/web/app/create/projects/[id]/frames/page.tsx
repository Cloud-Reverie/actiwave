"use client";
/**
 * 首帧墙(整改计划 1.2,ADR-054;第 2A 期改成画布板口径):把全部拍的首帧铺开,先审首帧、再生成视频。
 * - 每张卡显示这一拍首帧口上的节点:AI 图片节点(最新一轮候选,点一张就是挑中,写成对这个节点的操作)、上传的图、设定图。
 * - 勾选多拍后「出首帧」或「生成视频」:先给一张汇总确认(分几类、合计估价、今日剩余额度),回答后整批受理。
 *   首帧口空着的拍由这次批量各建一个归属于它的 AI 图片节点接上再出图;接了上传的图或设定图的拍不用出图。
 * - 改提示词、换图、换模型在分镜页里做;这里只负责铺开、挑选、批量生成。
 */
import { use, useMemo, useState, type ReactNode } from "react";
import Link from "next/link";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { api } from "@actiwave/api/client";
import { creatorProjectsQueryRoot, useCreatorBoardBatch, useCreatorFrameWall } from "@actiwave/api/react";
import type { BoardBatchAnswers, BoardBatchSummaryItem, FrameWallAsset, FrameWallItem } from "@actiwave/api";
import { Loading } from "@/components/loading";
import { Modal } from "@/components/modal";
import { ProjectNavigation } from "@/components/project-navigation";
import { WorkEyebrow } from "@/components/work-eyebrow";
import { shotPageHref } from "../graph/shot/[shotId]/next/canvas-url";

type Filter = "all" | "no-frame" | "pick" | "review" | "video-busy" | "video-done" | "failed";
type BatchKind = "frame" | "video";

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

/** 首帧口上 AI 节点挑中的那张 */
const pickedOf = (i: FrameWallItem) => (i.first.kind === "ai" ? i.first.picked?.assetId : undefined);
/** 最新一轮里还有候选在出图 */
const frameBusy = (i: FrameWallItem) => i.candidates.some((c) => busy(c.status));
/** 最新一轮出了图,挑中的却不是这一轮的(包括一张都还没挑) */
const needsPick = (i: FrameWallItem) =>
  i.first.kind === "ai" && i.candidates.some((c) => c.status === "ready") && !i.candidates.some((c) => c.id === pickedOf(i));

function stageOf(i: FrameWallItem): Exclude<Filter, "all"> {
  if (i.video?.status === "failed" || (i.candidates.length > 0 && i.candidates.every((c) => c.status === "failed"))) return "failed";
  // 待挑选优先于视频状态:已有视频的拍重出首帧后,新候选要能在「待挑选」里找到
  if (needsPick(i)) return "pick";
  if (busy(i.video?.status)) return "video-busy";
  if (i.video?.status === "ready") return "video-done";
  if (i.frameUrl) return "review";
  return "no-frame";
}

/** 能出首帧:首帧口空着或接的是 AI 图片节点,并且这个节点没在出图 */
const canFrame = (i: FrameWallItem) => (i.first.kind === "none" || i.first.kind === "ai") && !frameBusy(i);
/** 能生成视频:没有进行中的视频任务(图带不带、模型收不收,在汇总里说清楚) */
const canVideo = (i: FrameWallItem) => !busy(i.video?.status);

/** 首帧口上接的是什么,一句话 */
function sourceOf(i: FrameWallItem): string {
  switch (i.first.kind) {
    case "none": return "首帧口空着";
    case "ai": return i.first.picked ? "AI 图" : "AI 图 · 还没挑";
    case "file": return "上传的图";
    case "entity": return `设定图 · ${i.first.name}`;
    case "other": return i.first.message;
  }
}

/** 单拍按钮为什么是灰的(一行说明,UI 巡检 2026-12) */
function blockedReason(i: FrameWallItem): string | null {
  if (frameBusy(i)) return "首帧出图中，好了再挑";
  if (busy(i.video?.status)) return "视频生成中";
  if (i.first.kind === "file" || i.first.kind === "entity") return "首帧口接的不是 AI 图，不用出图；要换在分镜里换";
  if (i.first.kind === "other") return "首帧口接的东西拿不到图，在分镜里重新接一下";
  return null;
}

const yuan = (milli: number) => `${(milli / 1000).toFixed(2)} 元`;

export default function FrameWallPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const qc = useQueryClient();
  const wall = useCreatorFrameWall(id);
  const batch = useCreatorBoardBatch(id);
  const pick = useMutation({
    mutationFn: async ({ item, assetId }: { item: FrameWallItem; assetId: string }) => {
      if (item.first.kind !== "ai") throw new Error("首帧口上不是 AI 图片节点");
      const old = item.first.picked;
      const res = await api.creatorShotOps(id, item.shotId, {
        batchId: crypto.randomUUID(),
        ops: [{ op: "set", target: { kind: "node", node: item.first.nodeId }, field: "picked", ...(old ? { old } : {}), value: { assetId } }],
      });
      const outcome = res.outcomes[0];
      if (outcome?.status === "conflict") throw new Error("这个节点刚在别处换过图，已刷新，再挑一次");
      if (outcome?.status === "rejected") throw new Error(outcome.message ?? "这张图不能用");
      return res;
    },
    onSettled: () => void qc.invalidateQueries({ queryKey: [...creatorProjectsQueryRoot, id] }),
  });
  const [filter, setFilter] = useState<Filter>("all");
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [summary, setSummary] = useState<{ kind: BatchKind; targets: FrameWallItem[]; key: string; items: BoardBatchSummaryItem[]; remainingMilli: number | null } | null>(null);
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

  /** 先要汇总:同一个 idempotencyKey 用到受理,重复点「开始」只受理一次 */
  const openSummary = async (kind: BatchKind, targets: FrameWallItem[]) => {
    setNotice(null);
    pick.reset();
    const key = crypto.randomUUID();
    try {
      const res = await batch.mutateAsync({ idempotencyKey: key, kind, preview: true, items: targets.map((t) => ({ shotId: t.shotId, beatId: t.beatId })) });
      if (res.status === "summary") setSummary({ kind, targets, key, items: res.items, remainingMilli: res.remainingMilli });
    } catch {
      /* 错误信息由 batch.error 显示 */
    }
  };

  const start = async (answers: BoardBatchAnswers) => {
    if (!summary) return;
    const { kind, targets, key } = summary;
    try {
      const res = await batch.mutateAsync({ idempotencyKey: key, kind, answers, items: targets.map((t) => ({ shotId: t.shotId, beatId: t.beatId })) });
      if (res.status === "summary") {
        // 内容刚变过,多出了要选的一类:按新的汇总再确认一次
        setSummary({ ...summary, items: res.items, remainingMilli: res.remainingMilli });
        return;
      }
      const head = kind === "frame"
        ? `已开始出首帧：${res.beats} 拍，共 ${res.assetIds.length} 张，出图后在卡片下方点一张挑中。`
        : `已开始生成 ${res.beats} 拍的视频，完成后这里会自动刷新。`;
      const tail = [res.skipped.length > 0 ? `${res.skipped.length} 拍这次跳过。` : "", ...res.notices].filter(Boolean).join(" ");
      setNotice(res.replayed ? "这一批之前已经提交过了，没有重复提交。" : `${head}${tail ? ` ${tail}` : ""}`);
      setPicked((s) => {
        const n = new Set(s);
        for (const t of targets) n.delete(keyOf(t));
        return n;
      });
      setSummary(null);
    } catch {
      setSummary(null);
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
          <p>先把每一拍的首帧铺开审一遍，满意的再生成视频，废片在首帧阶段就拦下。墙上显示的是每一拍首帧口上接的图。</p>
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
            title={selected.length > frameTargets.length ? "首帧口接的是上传的图、设定图，或者正在出图的拍会被跳过" : undefined}
            onClick={() => void openSummary("frame", frameTargets)}
          >
            出首帧（{frameTargets.length}）
          </button>
          <button
            type="button"
            className="btn btn-primary"
            disabled={videoTargets.length === 0 || batch.isPending}
            title={selected.length > videoTargets.length ? "视频生成中的拍会被跳过" : undefined}
            onClick={() => void openSummary("video", videoTargets)}
          >
            生成视频（{videoTargets.length}）
          </button>
        </div>
      </div>
      {selected.length === 0 && items.length > 0 && (
        <p className="frame-wall-tip">勾选卡片（或「全选当前筛选」）后，可以批量出首帧、生成视频；开始前会先给一张汇总确认。</p>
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
      {batch.error && !summary && <p className="form-error" role="alert">{batch.error.message}</p>}
      {pick.error && <p className="form-error" role="alert">挑选没有成功：{pick.error.message}</p>}

      {items.length === 0 ? (
        <div className="list-state">
          <h2>还没有可以出首帧的拍</h2>
          <p>先在剧情分支里建好分镜和拍。</p>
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
              <Link href={shotPageHref(id, g.shotId)}>打开分镜</Link>
            </header>
            <div className="frame-wall-grid">
              {g.items.map((i) => (
                <FrameCard
                  key={keyOf(i)}
                  item={i}
                  href={editHref(id, i)}
                  picked={picked.has(keyOf(i))}
                  onToggle={() => toggle(i)}
                  disabled={batch.isPending}
                  picking={pick.isPending ? pick.variables?.assetId ?? null : null}
                  onPick={(assetId) => pick.mutate({ item: i, assetId })}
                  onFrame={() => void openSummary("frame", [i])}
                  onVideo={() => void openSummary("video", [i])}
                />
              ))}
            </div>
          </section>
        ))}
        </div>
      )}

      {summary && (
        <BatchSummary
          key={summary.key + summary.items.map((x) => x.category).join()}
          kind={summary.kind}
          items={summary.items}
          remainingMilli={summary.remainingMilli}
          busy={batch.isPending}
          error={batch.error?.message ?? null}
          onCancel={() => {
            batch.reset();
            setSummary(null);
          }}
          onStart={(answers) => void start(answers)}
        />
      )}
    </main>
  );
}

/** 在分镜里打开:首帧口上是节点就打开那个节点的弹层,否则打开这一拍 */
function editHref(projectId: string, i: FrameWallItem): string {
  const ref = i.first.kind === "ai" || i.first.kind === "file" ? `image:${i.first.nodeId}` : `beat:${i.beatId}`;
  return `${shotPageHref(projectId, i.shotId)}?node=${ref}&edit=${ref}`;
}

function FrameCard({
  item: i,
  href,
  picked,
  onToggle,
  disabled,
  picking,
  onPick,
  onFrame,
  onVideo,
}: {
  item: FrameWallItem;
  href: string;
  picked: boolean;
  onToggle: () => void;
  disabled: boolean;
  picking: string | null;
  onPick: (assetId: string) => void;
  onFrame: () => void;
  onVideo: () => void;
}) {
  const current = pickedOf(i);
  // 只有一张且就是挑中的那张时不必再挑;多张或最新一轮不是挑中的那张时铺出缩略图
  const strip = i.candidates.length > 1 || (i.candidates.length === 1 && i.candidates[0]!.id !== current) ? i.candidates : [];
  const videoUrl = i.video?.status === "ready" ? i.video.url : null;
  const stage = stageOf(i);
  const failedFrame = i.candidates.find((c) => c.status === "failed");
  return (
    <article className={`frame-card${picked ? " picked" : ""}`}>
      <label className="frame-card-pick">
        <input type="checkbox" checked={picked} onChange={onToggle} aria-label={`选择第 ${i.beatIndex + 1} 拍`} />
        第 {i.beatIndex + 1} 拍 · {(i.durationMs / 1000).toFixed(1)}s
      </label>
      <div className="frame-card-media">
        {videoUrl ? (
          <video src={videoUrl} poster={i.frameUrl ?? undefined} controls muted playsInline preload="none" />
        ) : i.frameUrl ? (
          // eslint-disable-next-line @next/next/no-img-element -- 本地存储直出,非 next/image 托管
          <img src={i.frameUrl} alt={`第 ${i.beatIndex + 1} 拍首帧`} loading="lazy" />
        ) : (
          <span className="frame-card-placeholder">
            {frameBusy(i) ? "首帧出图中…" : needsPick(i) ? "出好了，在下面挑一张" : failedFrame && stage === "failed" ? "首帧出图失败" : "还没有首帧"}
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
              chosen={c.id === current}
              busy={picking === c.id}
              disabled={picking !== null}
              onPick={() => onPick(c.id)}
            />
          ))}
        </div>
      )}
      <p className="frame-card-source">
        <span>{sourceOf(i)}</span>
        <Link href={href}>在分镜里打开</Link>
      </p>
      <p className="frame-card-desc" title={i.description}>
        <span className="frame-card-desc-label">这一拍</span>
        {i.description || "（还没有描述）"}
      </p>
      {stage === "failed" && (
        <p className="frame-card-error">{i.video?.status === "failed" ? i.video.error : failedFrame?.error}</p>
      )}
      {blockedReason(i) && <p className="frame-card-hint">{blockedReason(i)}</p>}
      <div className="frame-card-actions">
        <button type="button" className="graph-btn ghost" disabled={disabled || !canFrame(i)} onClick={onFrame}>
          {i.first.kind === "ai" ? "再出一轮" : "出首帧"}
        </button>
        <button type="button" className="graph-btn" disabled={disabled || !canVideo(i)} onClick={onVideo}>
          {i.video ? "重新生成视频" : "生成视频"}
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
      <span className={`frame-cand s-${c.status}`} title={c.status === "failed" ? (c.error ?? "出图失败") : "出图中"}>
        {c.status === "failed" ? "失败" : "…"}
      </span>
    );
  return (
    <button
      type="button"
      className={`frame-cand${chosen ? " chosen" : ""}`}
      aria-pressed={chosen}
      disabled={disabled || chosen}
      title={chosen ? `候选 ${index}：当前首帧，视频按它生成` : `候选 ${index}：点一下挑中它`}
      onClick={onPick}
    >
      {/* eslint-disable-next-line @next/next/no-img-element -- 本地存储直出,非 next/image 托管 */}
      <img src={c.url} alt={`候选 ${index}`} loading="lazy" />
      {chosen && <span className="frame-cand-mark">当前</span>}
      {picking && <span className="frame-cand-mark">挑选中…</span>}
    </button>
  );
}

const GROUP_TITLE: Record<"noImage" | "unusable" | "prefer", string> = {
  noImage: "一张图都不带",
  unusable: "接了当前模型用不上的图",
  prefer: "首尾帧和参考图都接了，还没选过用哪边",
};

/**
 * 批量生成前的汇总确认(方案「生成前的检查」最后一段):所选的拍分成几类,每类选一次。
 * 一张图都不带的、接了用不上的图的,默认跳过;首尾帧和参考图二选一没有默认,选完才能开始;其余直接生成。
 * 写出这次生成几拍、合计估价和今日剩余额度;额度不够时整批不受理。
 */
function BatchSummary({
  kind,
  items,
  remainingMilli,
  busy: submitting,
  error,
  onCancel,
  onStart,
}: {
  kind: BatchKind;
  items: BoardBatchSummaryItem[];
  remainingMilli: number | null;
  busy: boolean;
  error: string | null;
  onCancel: () => void;
  onStart: (answers: BoardBatchAnswers) => void;
}) {
  const [noImage, setNoImage] = useState<"skip" | "go">("skip");
  const [unusable, setUnusable] = useState<"skip" | "drop">("skip");
  const [prefer, setPrefer] = useState<"frames" | "refs" | undefined>(undefined);
  const of = (c: BoardBatchSummaryItem["category"]) => items.filter((x) => x.category === c);
  const go = of("go");
  const groups = { noImage: of("noImage"), unusable: of("unusable"), prefer: of("prefer") };
  const out = [...of("blocked"), ...of("skip")];
  const going = [
    ...go,
    ...(noImage === "go" ? groups.noImage : []),
    ...(unusable === "drop" ? groups.unusable : []),
    ...(prefer ? groups.prefer : []),
  ];
  const amount = going.reduce((s, x) => s + x.amount, 0);
  const unpriced = going.some((x) => x.estimateMilli === null);
  const total = going.reduce((s, x) => s + (x.estimateMilli ?? 0), 0);
  const short = remainingMilli !== null && total > remainingMilli;
  const needPrefer = groups.prefer.length > 0 && !prefer;
  const creates = going.filter((x) => x.creates).length;
  const title = kind === "frame" ? "出首帧" : "生成视频";

  return (
    <Modal title={`${title} · 开始前确认`} onClose={onCancel} width={520}>
      <div className="frame-batch">
        <p className="frame-batch-total">
          这次{title} <strong>{going.length}</strong> 拍{kind === "frame" ? `，共 ${amount} 张图` : `，共 ${amount} 秒`}
          {going.length > 0 && <>，合计约 <strong>{yuan(total)}</strong>{unpriced ? "（有的拍算不出价格，没算进去）" : ""}</>}。
          {remainingMilli !== null && <> 今日剩余额度 {yuan(remainingMilli)}。</>}
        </p>
        {short && <p className="form-error" role="alert">按估算，今日额度不够这一批；真不够时整批都不会受理，可以少选几拍，或者明天再来。</p>}
        {kind === "frame" && creates > 0 && (
          <p className="dim">其中 {creates} 拍的首帧口空着，会各新建一个 AI 图片节点接上再出图，在分镜里可以撤销。</p>
        )}
        <div className="frame-batch-groups">
          {groups.prefer.length > 0 && (
            <BatchGroup title={GROUP_TITLE.prefer} items={groups.prefer} hint="选择会记在各拍上，之后单拍生成也按它">
              <ChoiceRow name="prefer" value={prefer} onChange={setPrefer} options={[["frames", "都用首尾帧"], ["refs", "都用参考图"]]} />
            </BatchGroup>
          )}
          {groups.unusable.length > 0 && (
            <BatchGroup title={GROUP_TITLE.unusable} items={groups.unusable}>
              <ChoiceRow name="unusable" value={unusable} onChange={setUnusable} options={[["skip", "跳过"], ["drop", "不带它一起生成"]]} />
            </BatchGroup>
          )}
          {groups.noImage.length > 0 && (
            <BatchGroup title={GROUP_TITLE.noImage} items={groups.noImage} hint="模型只按提示词出画面，人物和场景可能和其它拍对不上">
              <ChoiceRow name="noImage" value={noImage} onChange={setNoImage} options={[["skip", "跳过"], ["go", "直接生成"]]} />
            </BatchGroup>
          )}
          {go.length > 0 && <BatchGroup title="直接生成" items={go} compact />}
          {out.length > 0 && <BatchGroup title="这次不生成" items={out} />}
        </div>
        <p className="graph-panel-hint dim">整批一起受理：额度不够时整批都不会提交，也不会扣费。</p>
        {error && <p className="form-error" role="alert">{error}</p>}
        <div className="graph-panel-actions">
          <button type="button" className="btn btn-secondary" onClick={onCancel}>
            取消
          </button>
          <button
            type="button"
            className="btn btn-primary"
            disabled={submitting || needPrefer || going.length === 0}
            title={needPrefer ? "先选首尾帧还是参考图" : going.length === 0 ? "这一批没有要生成的拍" : undefined}
            onClick={() => onStart({ noImage, unusable, ...(prefer ? { prefer } : {}) })}
          >
            {submitting ? "提交中…" : `开始${title}`}
          </button>
        </div>
      </div>
    </Modal>
  );
}

function BatchGroup({ title, items, hint, compact, children }: {
  title: string;
  items: BoardBatchSummaryItem[];
  hint?: string;
  compact?: boolean;
  children?: ReactNode;
}) {
  return (
    <section className="frame-batch-group">
      <h3>
        {title}
        <span className="frame-wall-count">{items.length}</span>
      </h3>
      {hint && <p className="dim">{hint}</p>}
      {children}
      <ul className={compact ? "frame-batch-list compact" : "frame-batch-list"}>
        {items.map((x) => (
          <li key={`${x.shotId}/${x.beatId}`}>
            {x.label}
            {!compact && x.message && <span className="dim">：{x.message}</span>}
          </li>
        ))}
      </ul>
    </section>
  );
}

function ChoiceRow<T extends string>({ name, value, onChange, options }: {
  name: string;
  value: T | undefined;
  onChange: (v: T) => void;
  options: Array<[T, string]>;
}) {
  return (
    <div className="frame-batch-choice" role="radiogroup">
      {options.map(([v, label]) => (
        <label key={v}>
          <input type="radio" name={name} checked={value === v} onChange={() => onChange(v)} />
          {label}
        </label>
      ))}
    </div>
  );
}

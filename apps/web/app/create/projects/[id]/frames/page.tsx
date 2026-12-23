"use client";
/**
 * 画面与视频(ADR-054、ADR-094):全部拍按剧情顺序铺开,出首帧、换一张、做视频、就地看视频都在这一页。
 * - 右上角的主按钮跟着进度走:还缺首帧时是「给缺的 N 拍出首帧」,齐了以后是「做视频」;开始前都先确认一次(batch-confirm.tsx)。
 * - 挑拍模式(「我自己挑要做的拍」,或网址带 ?do=video):勾几拍,底下的条上写着要多少点。
 * - 改内容、换图、换模型去画布里做,每一镜和每一拍都能点过去。概览的「下一步」用 ?do=frame、?do=video、#shot-<分镜> 过来。
 */
import { use, useEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { api } from "@actiwave/api/client";
import { creatorProjectsQueryRoot, useBatchEstimate, useCreatorCredits, useCreatorFrameWall, useWorkProgress } from "@actiwave/api/react";
import type { FrameWallItem } from "@actiwave/api";
import { IconArrowRight, IconPlay } from "@/components/icons";
import { Loading } from "@/components/loading";
import { ProjectNavigation } from "@/components/project-navigation";
import { Tabs } from "@/components/tabs";
import { WorkPageHead } from "@/components/work-page-head";
import { useAssistantFocus } from "@/lib/assistant-focus";
import { MEDIA_TABS, beatKey, canFrame, canVideo, frameBusy, mediaStage, shotLeadText, type MediaTab } from "@/lib/media-wall";
import { points } from "@/lib/usage-format";
import { shotPageHref } from "../graph/shot/[shotId]/canvas-url";
import { BatchConfirm, type BatchKind } from "./batch-confirm";
import { BeatCard } from "./beat-card";

const refsOf = (items: FrameWallItem[]) => items.map(({ shotId, beatId }) => ({ shotId, beatId }));

export default function MediaPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const base = `/create/projects/${id}`;
  const router = useRouter();
  const pathname = usePathname();
  const todo = useSearchParams().get("do");
  const qc = useQueryClient();
  const wall = useCreatorFrameWall(id);
  const progress = useWorkProgress(id).data;
  const credits = useCreatorCredits().data;
  const swap = useMutation({
    mutationFn: async ({ item, assetId }: { item: FrameWallItem; assetId: string }) => {
      if (item.first.kind !== "ai") throw new Error("首帧口上不是 AI 图片节点");
      const old = item.first.picked;
      const res = await api.creatorShotOps(id, item.shotId, {
        batchId: crypto.randomUUID(),
        ops: [{ op: "set", target: { kind: "node", node: item.first.nodeId }, field: "picked", ...(old ? { old } : {}), value: { assetId } }],
      });
      const outcome = res.outcomes[0];
      if (outcome?.status === "conflict") throw new Error("这一拍的图刚在别处换过，已经刷新，再点一次就好");
      if (outcome?.status === "rejected") throw new Error(outcome.message ?? "这张图不能用");
      return res;
    },
    onSettled: () => void qc.invalidateQueries({ queryKey: [...creatorProjectsQueryRoot, id] }),
  });
  const [tab, setTab] = useState<MediaTab>("all");
  const [confirm, setConfirm] = useState<{ kind: BatchKind; title: string; targets: FrameWallItem[]; own?: boolean } | null>(null);
  /** 挑拍模式下勾上的拍;null = 不在挑 */
  const [picked, setPicked] = useState<ReadonlySet<string> | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const shots = useMemo(() => wall.data?.shots ?? [], [wall.data]);
  const items = useMemo(() => wall.data?.items ?? [], [wall.data]);
  const counts = useMemo(() => {
    const c: Record<MediaTab, number> = { all: items.length, missing: 0, framed: 0, filmed: 0 };
    for (const i of items) c[mediaStage(i)]++;
    return c;
  }, [items]);
  const order = useMemo(() => new Map(shots.map((s, k) => [s.shotId, k + 1])), [shots]);
  const groups = shots
    .map((shot) => ({ shot, beats: items.filter((i) => i.shotId === shot.shotId && (tab === "all" || mediaStage(i) === tab)) }))
    .filter((g) => g.beats.length > 0 || tab === "all");

  // 小秘书的「当前」:挑拍模式下勾上的拍
  useAssistantFocus({
    selected: items.filter((i) => picked?.has(beatKey(i))).map((i) => ({ kind: "beat", id: i.beatId, shot: i.shotId, label: `${i.shotTitle || i.shotId} 第 ${i.beatIndex + 1} 拍` })),
  });

  const toFrame = useMemo(() => items.filter((i) => mediaStage(i) === "missing" && canFrame(i)), [items]);
  const toFilm = useMemo(() => items.filter((i) => mediaStage(i) === "framed" && canVideo(i)), [items]);
  const framing = items.filter((i) => mediaStage(i) === "missing" && frameBusy(i)).length;
  const frameCost = useBatchEstimate(id, "frame", refsOf(toFrame)).data?.totalMpt;

  const askFrames = () => setConfirm({ kind: "frame", title: toFrame.length === items.length ? `给 ${toFrame.length} 拍出首帧` : `给缺的 ${toFrame.length} 拍出首帧`, targets: toFrame });
  const askVideos = (targets: FrameWallItem[], own = false) => setConfirm({ kind: "video", title: `给 ${targets.length} 拍做视频`, targets, own });

  // 从概览的「下一步」过来:直接打开确认框,或者进挑拍模式;网址里的 ?do= 用完就去掉,刷新不会再弹一次
  const arrived = useRef(false);
  useEffect(() => {
    if (!wall.data || arrived.current) return;
    arrived.current = true;
    const shot = window.location.hash.slice(1);
    if (shot) document.getElementById(decodeURIComponent(shot))?.scrollIntoView({ block: "start" });
    if (!todo) return;
    if (todo === "frame" && toFrame.length > 0) askFrames();
    if (todo === "video") setPicked(new Set());
    router.replace(pathname, { scroll: false });
    // eslint-disable-next-line react-hooks/exhaustive-deps -- 只在第一次读到数据时做一次
  }, [wall.data]);

  if (wall.isLoading) return <Loading />;
  if (!wall.data)
    return (
      <div className="list-state" role="alert">
        <h1>画面暂时读不出来</h1>
        <p>{wall.error?.message ?? "作品不存在，或者你不能打开它。"}</p>
        <button type="button" className="btn btn-secondary" onClick={() => void wall.refetch()}>
          重试
        </button>
      </div>
    );

  const looksSkipped = progress?.skipped.includes("looks") ?? false;
  const upcoming = new Set(toFrame.flatMap((i) => i.characters));
  const faceless = looksSkipped ? [] : (progress?.characters ?? []).filter((p) => !p.ready && upcoming.has(p.slug));
  const unreadable = wall.data.unreadable;
  const seen = counts.framed + counts.filmed > 0;

  return (
    <main className="page media-page">
      <WorkPageHead
        projectId={id}
        title="画面与视频"
        tabs={
          items.length > 0 && <Tabs label="按进度看" value={tab} onChange={setTab} items={MEDIA_TABS.map((t) => ({ value: t.key, label: t.label, count: counts[t.key] }))} />
        }
        actions={
          <>
            {seen && (
              <Link className="btn btn-secondary" href={`${base}/play`}>
                <IconPlay size={16} /> 带着画面试玩
              </Link>
            )}
            {toFilm.length > 0 && !picked && (
              <button type="button" className={toFrame.length > 0 ? "btn btn-secondary" : "btn btn-primary"} onClick={() => askVideos(toFilm)}>
                做视频
              </button>
            )}
            {toFrame.length > 0 && !picked ? (
              <button type="button" className="btn btn-primary" onClick={askFrames}>
                {toFrame.length === items.length ? `给 ${toFrame.length} 拍出首帧` : `给缺的 ${toFrame.length} 拍出首帧`}
                {frameCost ? ` · 约 ${points(frameCost)}` : ""}
              </button>
            ) : (
              framing > 0 && <span className="media-busy">正在出首帧，还有 {framing} 拍</span>
            )}
          </>
        }
      />
      <ProjectNavigation id={id} active="frames" />

      {faceless.length > 0 && (
        <div className="media-banner">
          <i aria-hidden>{faceless[0]!.name.slice(0, 1)}</i>
          <p>
            <b>{faceless.map((p) => p.name).join("、")}</b>还没有定妆照。先定长相，后面各拍里才像同一个人。
          </p>
          <Link className="btn btn-secondary btn-sm" href={`${base}/codex?type=character&entity=${encodeURIComponent(faceless[0]!.slug)}`}>
            去定长相
          </Link>
        </div>
      )}
      {unreadable.length > 0 && (
        <div className="form-error" role="alert">
          有 {unreadable.length} 个分镜的内容读不出来，里面的拍没有列在这里：{unreadable.map((u) => `${u.shotTitle ?? u.shotId}（${u.at}）`).join("、")}。内容没有改动，请联系管理员处理。
        </div>
      )}
      {notice && (
        <p className="page-notice" role="status">
          {notice}
        </p>
      )}
      {swap.error && (
        <p className="form-error" role="alert">
          没有换成：{swap.error.message}
        </p>
      )}

      {items.length === 0 ? (
        <div className="list-state">
          <h2>还没有画面可以出</h2>
          <p>先在剧情里写好第一个分镜，再回来出图。</p>
          <Link className="btn btn-primary" href={`${base}/graph`}>
            去写故事
          </Link>
        </div>
      ) : groups.length === 0 ? (
        <p className="page-empty">{tab === "missing" ? "每一拍都有首帧了。" : tab === "framed" ? "没有等着做视频的拍。" : "还没有做好的视频。"}</p>
      ) : (
        <div className="media-wall">
          <div className="media-shots">
            {groups.map(({ shot, beats }) => (
              <section key={shot.shotId} id={`shot-${shot.shotId}`} className="media-shot" data-beats={beats.length} style={{ "--beats": Math.max(1, beats.length) } as CSSProperties}>
                <header>
                  <small>第 {order.get(shot.shotId)} 镜</small>
                  <h2>{shot.title || shot.shotId}</h2>
                  <span title={shotLeadText(shot, order)}>{shotLeadText(shot, order)}</span>
                  <Link className="text-link" href={shotPageHref(id, shot.shotId)}>
                    画布 <IconArrowRight size={13} />
                  </Link>
                </header>
                <div className="media-beats">
                  {beats.map((i) => (
                    <BeatCard
                      key={beatKey(i)}
                      projectId={id}
                      item={i}
                      disabled={confirm !== null}
                      swapping={swap.isPending ? (swap.variables?.assetId ?? null) : null}
                      onSwap={(assetId) => swap.mutate({ item: i, assetId })}
                      onFrame={() => setConfirm({ kind: "frame", title: i.frameUrl ? `第 ${i.beatIndex + 1} 拍再出一轮首帧` : `给第 ${i.beatIndex + 1} 拍出首帧`, targets: [i], own: true })}
                      onVideo={() => setConfirm({ kind: "video", title: i.playing ? `重做第 ${i.beatIndex + 1} 拍的视频` : `给第 ${i.beatIndex + 1} 拍做视频`, targets: [i], own: true })}
                      picking={
                        picked
                          ? {
                              on: picked.has(beatKey(i)),
                              toggle: () =>
                                setPicked((s) => {
                                  const n = new Set(s);
                                  if (!n.delete(beatKey(i))) n.add(beatKey(i));
                                  return n;
                                }),
                            }
                          : undefined
                      }
                    />
                  ))}
                  {beats.length === 0 && (
                    <Link className="media-card blank" href={shotPageHref(id, shot.shotId)}>
                      这一镜还没有拍，去画布里加
                    </Link>
                  )}
                </div>
              </section>
            ))}
          </div>
        </div>
      )}

      {picked && (
        <PickBar
          projectId={id}
          items={items}
          picked={picked}
          have={credits?.generateMpt}
          onPicked={setPicked}
          onFrames={(targets) => setConfirm({ kind: "frame", title: `给 ${targets.length} 拍出首帧`, targets, own: true })}
          onVideos={(targets) => askVideos(targets, true)}
        />
      )}
      {confirm && (
        <BatchConfirm
          projectId={id}
          kind={confirm.kind}
          title={confirm.title}
          targets={confirm.targets}
          people={progress?.characters ?? []}
          nudgeLooks={!looksSkipped}
          onPickOwn={
            confirm.own
              ? undefined
              : () => {
                  setConfirm(null);
                  setPicked(new Set());
                }
          }
          onClose={() => setConfirm(null)}
          onStarted={(message) => {
            setNotice(message);
            setConfirm(null);
            setPicked(null);
          }}
        />
      )}
    </main>
  );
}

/** 挑拍模式底下的条:勾了几拍、做视频约要多少点 */
function PickBar({
  projectId,
  items,
  picked,
  have,
  onPicked,
  onFrames,
  onVideos,
}: {
  projectId: string;
  items: FrameWallItem[];
  picked: ReadonlySet<string>;
  have: number | undefined;
  onPicked: (next: ReadonlySet<string> | null) => void;
  onFrames: (targets: FrameWallItem[]) => void;
  onVideos: (targets: FrameWallItem[]) => void;
}) {
  const able = items.filter(canVideo);
  const estimate = useBatchEstimate(projectId, "video", refsOf(able)).data;
  const mine = items.filter((i) => picked.has(beatKey(i)));
  /** 有首帧、还没视频的拍:一次勾上 */
  const rest = able.filter((i) => mediaStage(i) === "framed");
  const restOn = rest.length > 0 && rest.every((i) => picked.has(beatKey(i)));
  const videos = mine.filter(canVideo);
  const frames = mine.filter(canFrame);
  const cost = (estimate?.items ?? []).reduce((s, x) => s + (videos.some((v) => beatKey(v) === beatKey(x)) ? (x.estimateMpt ?? 0) : 0), 0);
  return (
    <div className="media-pickbar" role="region" aria-label="挑要做的拍">
      <p>
        <b>{mine.length === 0 ? "点卡片左上角，挑几拍来做" : `挑了 ${mine.length} 拍`}</b>
        <span>
          {videos.length > 0 && cost > 0 ? `做视频约 ${points(cost)}` : ""}
          {videos.length > 0 && cost > 0 && have !== undefined ? "，" : ""}
          {have !== undefined ? `现有 ${points(have)}` : ""}
        </span>
      </p>
      {rest.length > 0 && (
        <button type="button" className="batch-link" onClick={() => onPicked(new Set(restOn ? [] : [...picked, ...rest.map(beatKey)]))}>
          {restOn ? "全不选" : `勾上还没有视频的 ${rest.length} 拍`}
        </button>
      )}
      <div>
        <button type="button" className="btn btn-secondary" onClick={() => onPicked(null)}>
          取消
        </button>
        <button type="button" className="btn btn-secondary" disabled={frames.length === 0} onClick={() => onFrames(frames)}>
          出首帧{frames.length > 0 ? `（${frames.length} 拍）` : ""}
        </button>
        <button type="button" className="btn btn-primary" disabled={videos.length === 0} onClick={() => onVideos(videos)}>
          做视频{videos.length > 0 ? `（${videos.length} 拍）` : ""}
        </button>
      </div>
    </div>
  );
}

"use client";
import type { ReactNode } from "react";
import Link from "next/link";
import { useQuery } from "@tanstack/react-query";
import { api } from "@actiwave/api/client";
import { useCreatorAssetFiles } from "@actiwave/api/react";
import type { CodexEntityInfo } from "@actiwave/api";
import type { AssetRef, Beat, BeatTransition, Shot } from "@actiwave/dsl";
import { useAssetUploader, VIDEO_ACCEPT } from "@/components/asset-upload";
import { firstFrameSrc } from "@/lib/video-first-frame";
import { mergeDropProps, useAssetDrop } from "@/lib/asset-drag";
export type BeatField =
  | "durationMs"
  | "description"
  | "shotSize"
  | "cameraMove"
  | "lighting"
  | "dialogue"
  | "sfx"
  | "transition";
/** 拍入场过渡的中文名(缺省 fade) */
export const TRANSITION_LABEL: Record<BeatTransition, string> = {
  fade: "淡入淡出",
  cut: "硬切",
  black: "黑场渐亮",
};
const labels: Record<BeatField, string> = {
  durationMs: "时长",
  description: "情节",
  shotSize: "镜位",
  cameraMove: "运镜",
  lighting: "光线 / 氛围",
  dialogue: "对白 / 旁白",
  sfx: "音效",
  transition: "过渡",
};
export function ShotWorkbench({
  id,
  shot,
  selected,
  onSelect,
  referenced,
  dirty,
  saving,
  onSave,
  onDiscard,
  onInfo,
  onVoices,
  onEchoes,
  onCell,
  onAddBeat,
  onRemoveBeat,
  onAddChoice,
  onChoice,
  onPrompt,
  onVideo,
  onCanvas,
  error,
  storyline,
}: {
  id: string;
  shot: Shot;
  selected: number;
  onSelect: (index: number) => void;
  referenced: CodexEntityInfo[];
  dirty: boolean;
  saving: boolean;
  onSave: () => void;
  onDiscard: () => void;
  onInfo: () => void;
  /** 打开对白配音面板(ADR-058) */
  onVoices?: () => void;
  /** 打开回响面板(ADR-063 C7);只在结局分镜上有 */
  onEchoes?: () => void;
  onCell: (index: number, field: BeatField) => void;
  onAddBeat: () => void;
  onRemoveBeat: (index: number) => void;
  onAddChoice: (index: number) => void;
  onChoice: (id: string) => void;
  onPrompt: (index: number) => void;
  /** 设置/移除本拍视频(ADR-050):写草稿,随保存草稿落库;null=明确不放视频 */
  onVideo: (index: number, video: AssetRef | null) => void;
  onCanvas: () => void;
  error: ReactNode;
  storyline?: string | null;
}) {
  const index = Math.min(selected, shot.beats.length - 1),
    beat = shot.beats[index]!;
  const assets = useQuery({
    queryKey: ["creator", "projects", id, "beat-preview", shot.id, beat?.id],
    queryFn: () => api.creatorBeatAssets(id, shot.id, beat.id!),
    enabled: Boolean(beat?.id),
    refetchInterval: (q) =>
      q.state.data?.assets.some(
        (a) => a.status === "pending" || a.status === "generating",
      )
        ? 3000
        : false,
  });
  const media = assets.data?.assets ?? [];
  const frame = media.find(
    (a) => a.kind === "image" && a.status === "ready" && a.url,
  );
  const aiVideo = media.find(
    (a) => a.kind === "video" && a.status === "ready" && a.url,
  );
  // 拍视频(ADR-050):拍上引用优先;null=已移除;缺省沿用该拍 AI 视频
  const videoFiles = useCreatorAssetFiles(id, "video");
  const refVideo = beat.video
    ? videoFiles.data?.files.find((f) => f.assetId === beat.video!.assetId)
    : undefined;
  const videoUrl =
    beat.video === null
      ? undefined
      : beat.video
        ? (refVideo?.url ?? undefined)
        : (aiVideo?.url ?? undefined);
  const videoSource = beat.video ? "已选用视频" : "已生成视频";
  const uploader = useAssetUploader({
    projectId: id,
    accept: VIDEO_ACCEPT,
    multiple: false,
    onUploaded: (files) => {
      if (files[0]) onVideo(index, { assetId: files[0].assetId });
    },
  });
  // 资产栏拖来的视频(ADR-051)= 设为本拍视频
  const videoDrop = useAssetDrop("video", (file) =>
    onVideo(index, { assetId: file.assetId }),
  );
  const choices = shot.choices.filter((c) => c.anchorBeat === beat.id);
  const fieldText = (field: BeatField) =>
    field === "dialogue"
      ? beat.dialogue.map((d) => `${d.speaker || "旁白"}：${d.text}`).join("\n")
      : field === "durationMs"
        ? `${beat.durationMs / 1000} 秒`
        : field === "transition"
          ? TRANSITION_LABEL[beat.transition ?? "fade"]
          : field === "cameraMove"
            ? `${beat.cameraMove}${beat.cameraMoveNote ? " · " + beat.cameraMoveNote : ""}`
            : String(beat[field] || "未填写");
  return (
    <div className="shot-workbench">
      <div className="editor-page-heading">
        <div>
          <div className="eyebrow">DIRECT YOUR STORY</div>
          <h1>{shot.title || "分镜创作"}</h1>
          <p>{shot.intent || "把一个场景，编排成可以走进的故事。"}</p>
        </div>
        <div className="editor-heading-actions">
          <Link
            className="btn btn-secondary btn-sm"
            href={`/create/projects/${id}/graph${storyline ? "?storyline=" + encodeURIComponent(storyline) : ""}`}
          >
            ← 剧情分支
          </Link>
          <button
            className="btn btn-secondary btn-sm"
            type="button"
            onClick={onCanvas}
          >
            关系画布
          </button>
          <button
            className="btn btn-primary btn-sm"
            type="button"
            disabled={!dirty || saving}
            onClick={onSave}
          >
            {saving ? "保存中…" : "保存草稿"}
          </button>
        </div>
      </div>
      {error && <div className="workbench-error">{error}</div>}
      <div className="shot-workspace">
        <aside className="panel shot-beat-list">
          <div className="panel-title">
            <h2>分镜节奏</h2>
            <span>{shot.beats.length} 拍</span>
          </div>
          {shot.beats.map((b, i) => (
            <BeatListItem
              active={i === index}
              key={b.id ?? i}
              onClick={() => onSelect(i)}
              onDropVideo={(assetId) => {
                onVideo(i, { assetId });
                onSelect(i);
              }}
            >
              <span className="beat-number">
                {String(i + 1).padStart(2, "0")}
              </span>
              <span>
                <strong>第 {i + 1} 拍</strong>
                <small>
                  {b.durationMs / 1000} 秒 · {b.shotSize}
                </small>
                <p>{b.description || "等待你写下这一拍"}</p>
              </span>
            </BeatListItem>
          ))}
          <button
            type="button"
            className="btn btn-secondary"
            onClick={() => {
              onAddBeat();
              onSelect(shot.beats.length);
            }}
          >
            ＋ 添加一拍
          </button>
        </aside>
        <section className="panel panel-pad shot-preview">
          <div className="panel-title">
            <h2>第 {index + 1} 拍 · 画面与叙事</h2>
            <button
              type="button"
              className="btn btn-ghost btn-sm"
              onClick={onInfo}
            >
              编辑分镜信息
            </button>
            {onVoices && (
              <button type="button" className="btn btn-ghost btn-sm" onClick={onVoices}>
                对白配音
              </button>
            )}
            {onEchoes && (
              <button type="button" className="btn btn-ghost btn-sm" onClick={onEchoes}>
                回响{shot.echoes?.length ? ` · ${shot.echoes.length}` : ""}
              </button>
            )}
          </div>
          <div
            className={`shot-media${uploader.dragging || videoDrop.over ? " dragging" : ""}${videoDrop.armed ? " asset-drop-armed" : ""}`}
            key={beat.id ?? index}
            {...mergeDropProps(uploader.dropProps, videoDrop.dropProps)}
          >
            {videoUrl ? (
              <video
                controls
                playsInline
                preload="metadata"
                // 不用首帧图当 poster：上传或选用的视频与 AI 首帧无关，会显示一张对不上的图；
                // 让浏览器画视频自己的首帧（#t= 片段兼顾 iOS Safari）
                src={firstFrameSrc(videoUrl)}
              />
            ) : frame?.url ? (
              <img src={frame.url} alt={`第 ${index + 1} 拍已生成首帧`} />
            ) : (
              <div className="shot-media-empty">
                <span>▷</span>
                <strong>画面，正在故事里酝酿。</strong>
                <p>完善这一拍，再生成首帧与视频。</p>
              </div>
            )}
          </div>
          <div className="shot-media-caption">
            <span>
              {videoUrl ? videoSource : frame ? "已生成首帧" : "尚无就绪画面"} ·{" "}
              {beat.durationMs / 1000} 秒
            </span>
            <span className="shot-media-actions">
              {uploader.button(
                videoUrl ? "替换视频" : "上传本拍视频",
                "btn btn-secondary btn-sm",
              )}
              {videoUrl && (
                <button
                  className="btn btn-ghost btn-sm"
                  type="button"
                  disabled={uploader.uploading}
                  onClick={() => onVideo(index, null)}
                >
                  移除视频
                </button>
              )}
              <button
                className="btn btn-primary btn-sm"
                type="button"
                onClick={() => onPrompt(index)}
              >
                提示词与生成 →
              </button>
            </span>
          </div>
          {uploader.error && <p className="form-error">{uploader.error}</p>}
          {!uploader.error && (
            <p className="hint shot-media-hint">
              {uploader.dragging
                ? "松开即可上传为本拍视频"
                : videoDrop.over
                  ? "松开即可设为本拍视频"
                  : videoDrop.armed
                    ? "点画面或左侧的拍,即可设为该拍视频"
                  : "可上传 MP4(H.264 编码,80MB 以内),也可把视频文件或资产栏里的视频拖到画面上;保存草稿后生效。"}
            </p>
          )}
          {assets.isError && (
            <p className="form-error">
              画面加载失败，请重试。
              <button
                className="row-action"
                type="button"
                onClick={() => assets.refetch()}
              >
                重试
              </button>
            </p>
          )}
          <dl className="beat-fields">
            {(Object.keys(labels) as BeatField[]).map((field) => (
              <div key={field}>
                <dt>{labels[field]}</dt>
                <dd>{fieldText(field)}</dd>
                <button
                  className="row-action"
                  type="button"
                  onClick={() => onCell(index, field)}
                  aria-label={`编辑第 ${index + 1} 拍${labels[field]}`}
                >
                  编辑
                </button>
              </div>
            ))}
          </dl>
          <div className="shot-beat-actions">
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              onClick={() => onAddChoice(index)}
              disabled={choices.length > 0}
            >
              ＋ 添加交互选择
            </button>
            <button
              type="button"
              className="btn btn-ghost btn-sm"
              onClick={() => onRemoveBeat(index)}
              disabled={shot.beats.length <= 1 || choices.length > 0}
            >
              删除本拍
            </button>
          </div>
        </section>
        <aside className="panel panel-pad shot-inspector">
          <div className="panel-title">
            <h2>交互选择</h2>
            <span className="proj-pill">{choices.length} 张</span>
          </div>
          {choices.length ? (
            choices.map((c) => (
              <section className="shot-choice" key={c.id}>
                <p>{c.narration || "在这里，故事有了不同的可能。"}</p>
                {c.options.map((o, i) => (
                  <div className="shot-choice-option" key={o.id}>
                    <b>{String.fromCharCode(65 + i)}</b>
                    <span>
                      {o.label || "待填写选项"}
                      <small>
                        {o.effects.length
                          ? `${o.effects.length} 项变量影响 · `
                          : ""}
                        {o.goto ? "跳转分镜" : "继续故事"}
                      </small>
                    </span>
                  </div>
                ))}
                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  onClick={() => onChoice(c.id)}
                >
                  编辑选择卡
                </button>
              </section>
            ))
          ) : (
            <div className="planned-panel">
              <p>这一拍还没有交互选择。画面结束时，可以让观众决定下一步。</p>
              <button
                className="btn btn-secondary btn-sm"
                type="button"
                onClick={() => onAddChoice(index)}
              >
                添加选择卡
              </button>
            </div>
          )}
          <h3>引用的设定</h3>
          <div className="reference-tags">
            {referenced.length ? (
              referenced.map((e) => (
                <Link
                  className="proj-pill"
                  key={e.slug}
                  href={`/create/projects/${id}/codex?${new URLSearchParams({ view: "library", type: e.type, entity: e.slug })}`}
                >
                  @{e.name}
                </Link>
              ))
            ) : (
              <p className="hint">
                在情节或对白中输入 @人物 / 场景名称，即可关联设定。
              </p>
            )}
          </div>
          <p className="shot-guidance">
            生成的画面与视频可在任务中查看。确认草稿后，再发布为观众可体验的版本。
          </p>
        </aside>
      </div>
      <div className="editor-status">
        <span>
          {dirty ? "有未保存的修改" : "草稿已保存"} · 第 {index + 1} /{" "}
          {shot.beats.length} 拍
        </span>
        {dirty && (
          <button className="row-action" type="button" onClick={onDiscard}>
            放弃未保存修改
          </button>
        )}
        <span>保存草稿后，试玩确认再发布。</span>
        {/* 手机上标题区随内容滚走,保存按钮放进贴底状态条(ADR-052;桌面隐藏) */}
        <button
          className="btn btn-primary btn-sm status-save"
          type="button"
          disabled={!dirty || saving}
          onClick={onSave}
        >
          {saving ? "保存中…" : "保存草稿"}
        </button>
      </div>
    </div>
  );
}

/** 拍列表项:接资产栏拖来的视频,设为该拍视频(ADR-051) */
function BeatListItem({
  active,
  onClick,
  onDropVideo,
  children,
}: {
  active: boolean;
  onClick: () => void;
  onDropVideo: (assetId: string) => void;
  children: ReactNode;
}) {
  const { dropProps, over, armed } = useAssetDrop("video", (file) => onDropVideo(file.assetId));
  return (
    <button
      className={`shot-beat-item${active ? " active" : ""}${over ? " asset-drop-over" : ""}${armed ? " asset-drop-armed" : ""}`}
      type="button"
      onClick={onClick}
      {...dropProps}
    >
      {children}
    </button>
  );
}

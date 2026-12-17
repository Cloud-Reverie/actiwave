"use client";
import type { ReactNode } from "react";
import Link from "next/link";
import { useQuery } from "@tanstack/react-query";
import { api } from "@actiwave/api/client";
import { useCreatorAssetFiles } from "@actiwave/api/react";
import type { CodexEntityInfo } from "@actiwave/api";
import { l10nKey, l10nPrefix, type AssetRef, type Beat, type BeatTransition, type Shot } from "@actiwave/dsl";
import { useAssetUploader, VIDEO_ACCEPT } from "@/components/asset-upload";
import { DeskStatus, TranslationRows } from "@/components/edit-language";
import { langName, shotOwnUnits, shownText, unitsUnder } from "@/lib/localization";
import type { TranslationDesk } from "@/lib/translation-desk";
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
  nav,
  viewSwitch,
  editSwitch = null,
  translation = null,
  sourceLang = "zh",
  error,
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
  /** 航标岛(页头内嵌版,ADR-071) */
  nav: ReactNode;
  /** 工作台 | 关系 分段控件 */
  viewSwitch: ReactNode;
  /** 页头「编辑语言」(ADR-074 第 6 期);作品没加别的语言时为空 */
  editSwitch?: ReactNode;
  /** 切到译文语言时的译文工作台:玩家看得到的文字原位改译文,结构类字段只读;看原文时为 null */
  translation?: TranslationDesk | null;
  /** 原文语言(只读提示里用) */
  sourceLang?: string;
  error: ReactNode;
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
  // 就地编辑(第 6 期):这一拍、这几张选择卡、这一幕自己的条目
  const tr = translation;
  const units = tr?.view?.units ?? [];
  const beatUnits = tr && beat.id ? unitsUnder(units, l10nPrefix.beat(shot.id, beat.id)) : [];
  const covered = new Set(
    beatUnits.flatMap((u) => (u.key === l10nKey.narration(shot.id, beat.id!) ? ["description" as const] : u.key.includes("/line/") ? ["dialogue" as const] : [])),
  );
  const shownTitle = tr ? shownText(tr.unitOf.get(l10nKey.shot(shot.id, "title")), shot.title || "分镜创作") : null;
  /** 拍列表里每拍的一句:看译文时取这一拍第一条条目的译文 */
  const beatLine = (b: Beat) => {
    if (!tr || !b.id) return b.description || "等待你写下这一拍";
    const first = unitsUnder(units, l10nPrefix.beat(shot.id, b.id))[0];
    return first ? shownText(first, first.source).text : b.description || "这一拍没有玩家看得到的文字";
  };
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
    <div className={tr ? "shot-workbench translating" : "shot-workbench"}>
      <div className="shot-workbench-nav">{nav}</div>
      <div className="editor-page-heading">
        <div>
          <div className="eyebrow">DIRECT YOUR STORY</div>
          <h1 lang={tr && shownTitle?.translated ? tr.lang : undefined}>
            {shownTitle ? shownTitle.text : shot.title || "分镜创作"}
            {shownTitle && !shownTitle.translated ? <span className="inplace-untranslated">没译</span> : null}
          </h1>
          <p>{shot.intent || "把一个场景，编排成可以走进的故事。"}</p>
        </div>
        <div className="editor-heading-actions">
          {/* 新分镜页在集成分支上开发,第 2B 期切换时连同这个旧页面一起去掉 */}
          <Link className="btn btn-secondary btn-sm" href={`/create/projects/${id}/graph/shot/${encodeURIComponent(shot.id)}/next`}>
            新分镜页（开发中）
          </Link>
          {editSwitch}
          {viewSwitch}
          {tr && !dirty ? null : (
            <button
              className="btn btn-primary btn-sm"
              type="button"
              disabled={!dirty || saving}
              onClick={onSave}
            >
              {saving ? "保存中…" : "保存草稿"}
            </button>
          )}
        </div>
      </div>
      {error && <div className="workbench-error">{error}</div>}
      {tr ? <DeskStatus desk={tr} /> : null}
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
              readOnly={Boolean(tr)}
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
                <p lang={tr ? tr.lang : undefined}>{beatLine(b)}</p>
              </span>
            </BeatListItem>
          ))}
          {tr ? null : (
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
          )}
        </aside>
        <section className="panel panel-pad shot-preview">
          <div className="panel-title">
            <h2>第 {index + 1} 拍 · 画面与叙事</h2>
            {tr ? null : (
              <>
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
              </>
            )}
          </div>
          <div
            className={`shot-media${uploader.dragging || videoDrop.over ? " dragging" : ""}${videoDrop.armed ? " asset-drop-armed" : ""}`}
            key={beat.id ?? index}
            {...(tr ? {} : mergeDropProps(uploader.dropProps, videoDrop.dropProps))}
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
            {tr ? null : (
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
            )}
          </div>
          {uploader.error && <p className="form-error">{uploader.error}</p>}
          {!uploader.error && !tr && (
            <p className="hint shot-media-hint">
              {uploader.dragging
                ? "松开即可上传为本拍视频"
                : videoDrop.over
                  ? "松开即可设为本拍视频"
                  : videoDrop.armed
                    ? "点画面或左侧的拍，即可设为该拍视频"
                  : "可上传 MP4(H.264 编码，80MB 以内），也可把视频文件或资产栏里的视频拖到画面上；保存草稿后生效。"}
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
          {tr ? (
            <>
              <h3 className="inplace-title">这一拍玩家看到、听到的文字 · {langName(tr.lang)}</h3>
              <TranslationRows desk={tr} units={beatUnits} empty={<p className="hint">这一拍没有玩家看得到的文字（有对白时情节描述只给创作用）。</p>} />
              <h3 className="inplace-title">结构（只读，切回{langName(sourceLang)}再改）</h3>
            </>
          ) : null}
          <dl className={tr ? "beat-fields readonly" : "beat-fields"}>
            {(Object.keys(labels) as BeatField[])
              .filter((field) => !covered.has(field as "description" | "dialogue"))
              .map((field) => (
                <div key={field}>
                  <dt>{labels[field]}</dt>
                  <dd>{fieldText(field)}</dd>
                  {tr ? null : (
                    <button
                      className="row-action"
                      type="button"
                      onClick={() => onCell(index, field)}
                      aria-label={`编辑第 ${index + 1} 拍${labels[field]}`}
                    >
                      编辑
                    </button>
                  )}
                </div>
              ))}
          </dl>
          {tr ? null : (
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
          )}
        </section>
        <aside className="panel panel-pad shot-inspector">
          <div className="panel-title">
            <h2>交互选择</h2>
            <span className="proj-pill">{choices.length} 张</span>
          </div>
          {tr ? (
            choices.length ? (
              choices.map((c) => (
                <TranslationRows key={c.id} desk={tr} units={unitsUnder(units, l10nPrefix.choice(shot.id, c.id))} />
              ))
            ) : (
              <p className="hint">这一拍没有交互选择。</p>
            )
          ) : choices.length ? (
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
          {tr ? (
            <>
              <h3>这一幕 · 标题与简介</h3>
              <TranslationRows desk={tr} units={shotOwnUnits(units, shot.id)} empty={<p className="hint">这一幕没有标题、简介这类要译的文字。</p>} />
            </>
          ) : null}
          <h3>引用的设定</h3>
          <div className="reference-tags">
            {referenced.length ? (
              referenced.map((e) => (
                <Link
                  className="proj-pill"
                  key={e.slug}
                  href={`/create/projects/${id}/codex?${new URLSearchParams({ view: "library", type: e.type, entity: e.slug })}`}
                >
                  @{tr?.mentions.names.get(e.slug)?.translated ?? e.name}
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
          {tr ? `正在改${langName(tr.lang)}译文，逐条保存` : dirty ? "有未保存的修改" : "草稿已保存"} · 第 {index + 1} /{" "}
          {shot.beats.length} 拍
        </span>
        {dirty && (
          <button className="row-action" type="button" onClick={onDiscard}>
            放弃未保存修改
          </button>
        )}
        <span>{tr ? `时长、镜位、画面这些结构切回${langName(sourceLang)}再改。` : "保存草稿后，试玩确认再发布。"}</span>
        {/* 手机上标题区随内容滚走,保存按钮放进贴底状态条(ADR-052;桌面隐藏) */}
        {tr && !dirty ? null : (
          <button
            className="btn btn-primary btn-sm status-save"
            type="button"
            disabled={!dirty || saving}
            onClick={onSave}
          >
            {saving ? "保存中…" : "保存草稿"}
          </button>
        )}
      </div>
    </div>
  );
}

/** 拍列表项:接资产栏拖来的视频,设为该拍视频(ADR-051) */
function BeatListItem({
  active,
  readOnly = false,
  onClick,
  onDropVideo,
  children,
}: {
  active: boolean;
  /** 改译文时不接拖来的视频(结构只读) */
  readOnly?: boolean;
  onClick: () => void;
  onDropVideo: (assetId: string) => void;
  children: ReactNode;
}) {
  const { dropProps, over, armed } = useAssetDrop("video", (file) => onDropVideo(file.assetId));
  const drop = !readOnly;
  return (
    <button
      className={`shot-beat-item${active ? " active" : ""}${drop && over ? " asset-drop-over" : ""}${drop && armed ? " asset-drop-armed" : ""}`}
      type="button"
      onClick={onClick}
      {...(drop ? dropProps : {})}
    >
      {children}
    </button>
  );
}

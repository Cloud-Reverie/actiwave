"use client";
/**
 * 发布弹窗(ADR-028):changelog + 可见性 + 封面选择(项目图片资产) + 发布/下线。
 * 发布 = 校验(不过 400 展示 issues 文案)→ 版本快照 → status=published;重复发布出新版。
 * 离线产物(ADR-034/047):导出 Mac / Windows 应用——入队构建 worker,轮询到终态给下载链接(后续接 Steam)。
 * 发布页(inline)顶部预览「玩家看到的标题画面」,按作品当前主题渲染(ADR-053 氛围档)。
 * 2026-09-11 起入口迁移到「我的作品」列表页(画布页不再放发布按钮):
 * project 可省——缺省内部按 id 拉 detail(列表页无现成 detail;画布页传现有 detail 零额外请求)。
 */
import { useRef, useState, type ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import {
  api,
  usePublishProject,
  useOfflineProject,
  useCreateProjectExport,
  useProjectExports,
  useCreatorProject,
  useCreatorFrameWall,
} from "@actiwave/api/react";
import type { ExportJob, FrameWallItem, ProjectDetail } from "@actiwave/api";
import { PlayerTitlePreview } from "@actiwave/runtime-react";
import { BrandLogo } from "@/components/brand-logo";
import { Modal } from "@/components/modal";
import { Select } from "@/components/select";
import Link from "next/link";
import { unassignedReachable } from "./graph/chapter-view";
import { LanguageSettings, PublishLanguageNote } from "./language-settings";
import { EN, displayTranslation, langName, publishedLanguages, useLocalization } from "@/lib/localization";
import { l10nKey } from "@actiwave/dsl";

const VISIBILITY_LABELS: Record<ProjectDetail["visibility"], string> = {
  private: "私有(仅作者)",
  unlisted: "链接可见(直链可玩,不进列表)",
  public: "公开(进消费端首页)",
};

/** 发布成功提示里的「现在谁能玩到」 */
const VISIBILITY_DONE: Record<ProjectDetail["visibility"], string> = {
  private: "目前只有你自己能玩到",
  unlisted: "拿到链接的人都能玩，不会出现在首页",
  public: "已出现在首页「发现好故事」里",
};

/** 一拍有没有画面 / 视频(分镜上明确选了视频或不放视频时以分镜为准,否则看 AI 视频是否生成好) */
function beatMedia(i: FrameWallItem): { image: boolean; video: boolean } {
  const video = i.beatVideoAssetId !== undefined ? Boolean(i.beatVideoAssetId) : i.video?.status === "ready";
  return { image: i.chosenFrame?.status === "ready" || video, video };
}

/** 发布 / 下线前的确认:写清这次会发生什么,并提醒还没画面、没视频的拍(只提醒,不拦) */
function PublishConfirm({
  id,
  project,
  kind,
  busy,
  languages,
  onCancel,
  onConfirm,
}: {
  id: string;
  project: ProjectDetail;
  kind: "publish" | "offline";
  busy: boolean;
  languages: string[];
  onCancel: () => void;
  onConfirm: () => void;
}) {
  const wall = useCreatorFrameWall(id);
  const items = wall.data?.items ?? [];
  const noImage = items.filter((i) => !beatMedia(i).image).length;
  const noVideo = items.filter((i) => !beatMedia(i).video).length;
  const next = project.status === "published" ? "新版本" : "第一个版本";
  return (
    <div className="publish-confirm" role="alertdialog" aria-label={kind === "publish" ? "确认发布" : "确认下线"}>
      {kind === "publish" ? (
        <>
          <strong>确认发布{next}？</strong>
          <ul>
            <li>谁能玩到：{VISIBILITY_LABELS[project.visibility]}</li>
            {languages.length > 0 && <li>包含语言：{languages.join("、")}</li>}
            {wall.isLoading ? (
              <li className="dim">正在检查画面…</li>
            ) : items.length > 0 && (noImage > 0 || noVideo > 0) ? (
              <li className="warn">
                {noImage > 0 ? `${noImage} 拍还没有画面` : ""}
                {noImage > 0 && noVideo > 0 ? "，" : ""}
                {noVideo > 0 ? `${noVideo} 拍还没有视频` : ""}
                （共 {items.length} 拍），玩家在这些地方只会看到文字。
                <Link href={`/create/projects/${id}/frames`}>去首帧墙</Link>
              </li>
            ) : items.length > 0 ? (
              <li>画面：{items.length} 拍都有视频了</li>
            ) : null}
          </ul>
          <p className="dim">发布后再改草稿不会影响玩家；改好了再发布一次就是新版本。</p>
        </>
      ) : (
        <>
          <strong>确认下线？</strong>
          <p>下线后玩家就玩不到这部作品了，首页也不再展示。已发布的版本都会保留，随时可以重新发布。</p>
        </>
      )}
      <div className="publish-actions">
        <button type="button" className={`graph-btn ${kind === "publish" ? "primary" : "danger"}`} disabled={busy} onClick={onConfirm}>
          {busy ? "处理中…" : kind === "publish" ? "确认发布" : "确认下线"}
        </button>
        <button type="button" className="graph-btn" disabled={busy} onClick={onCancel}>
          再想想
        </button>
      </div>
    </div>
  );
}

export function PublishModal(props: {
  open: boolean;
  onClose: () => void;
  id: string;
  project?: ProjectDetail;
}) {
  return props.open ? <PublishPanel key={props.id} {...props} /> : null;
}
function PublishFrame({
  inline,
  children,
  ...props
}: {
  inline?: boolean;
  children: ReactNode;
  title: string;
  titleClassName?: string;
  onClose: () => void;
  width: number;
}) {
  return inline ? (
    <section className="panel panel-pad publish-panel">{children}</section>
  ) : (
    <Modal {...props}>{children}</Modal>
  );
}
export function PublishPanel({
  open,
  onClose,
  id,
  project: projectProp,
  inline = false,
}: {
  open: boolean;
  onClose: () => void;
  id: string;
  project?: ProjectDetail;
  inline?: boolean;
}) {
  // project 缺省时按 id 拉 detail(「我的作品」列表页用法);画布页传入则零请求
  const detailQuery = useCreatorProject(id);
  const project = projectProp ?? detailQuery.data;
  const metaRevision = useRef(project?.revision ?? 0);

  const publish = usePublishProject(id);
  const offline = useOfflineProject(id);
  const [changelog, setChangelog] = useState("");
  const [visibility, setVisibility] = useState(projectProp?.visibility);
  const [coverAssetId, setCoverAssetId] = useState<string | null | undefined>(
    projectProp?.coverAssetId,
  );
  const [titleImageAssetId, setTitleImageAssetId] = useState<string | null | undefined>(
    projectProp?.titleImageAssetId,
  );
  const [metaBusy, setMetaBusy] = useState(false);
  const metaLock = useRef(false);
  // 标题画面预览切语言(ADR-074):加了英文版就能看英文的标题、简介、封面与标题图
  const [previewLang, setPreviewLang] = useState<"zh" | "en">("zh");
  const hasEn = Boolean(project?.languages?.targets.some((t) => t.lang === EN));
  const { data: enView } = useLocalization(id, EN, open && hasEn);
  const [metaMsg, setMetaMsg] = useState<string | null>(null);
  // 发布 / 下线都先在面板里确认一步(之前一点就直接上线)
  const [confirming, setConfirming] = useState<"publish" | "offline" | null>(null);
  const [copied, setCopied] = useState(false);
  // detail 异步到达时回填本地态(只回填一次,用户已改则不覆盖)
  const [hydrated, setHydrated] = useState(Boolean(projectProp));
  if (!hydrated && project) {
    metaRevision.current = project.revision;
    setVisibility(project.visibility);
    setCoverAssetId(project.coverAssetId);
    setTitleImageAssetId(project.titleImageAssetId);
    setHydrated(true);
  }

  const { data: files } = useQuery({
    queryKey: ["creator", "projects", id, "cover-assets"],
    queryFn: () => api.creatorAssetFiles(id),
    enabled: open,
  });
  // 图组只出首槽位代表图(封面解析只认 items[0],见 works.service resolveCovers;
  // 若按槽位全展示,高亮按 assetId 匹配会整组同亮,且选非首槽位实际不生效)
  const images = (files?.files ?? [])
    .filter((f) => f.kind === "image" && f.url)
    .filter((f, i, arr) => arr.findIndex((x) => x.assetId === f.assetId) === i);

  const showEn = hasEn && previewLang === "en";
  // 发布会带上的语言与加了没开放的语言(没开放的不进发布版本)
  const { included: publishedIn, hidden: hiddenLangs } = publishedLanguages(project?.languages);
  // 发布时带上的语言(成功提示里写明;只有原文、没加过别的语言的作品不写)
  const [publishedWith, setPublishedWith] = useState<string[]>([]);
  const textOf = (key: string) => {
    const v = enView?.units.find((u) => u.key === key)?.value;
    return v ? displayTranslation(v) : undefined;
  };
  const variantUrl = (assetId: string | null | undefined, fallback: string | null | undefined) => {
    const variant = assetId ? enView?.media.find((m) => m.assetId === assetId)?.variantAssetId : undefined;
    return (variant ? images.find((f) => f.assetId === variant)?.url : undefined) ?? fallback ?? undefined;
  };
  const previewMeta = project
    ? showEn
      ? {
          title: textOf(l10nKey.workTitle) ?? project.title,
          synopsis: textOf(l10nKey.workSynopsis) ?? project.synopsis ?? undefined,
          coverUrl: variantUrl(project.coverAssetId, project.coverUrl),
          titleImageUrl: variantUrl(project.titleImageAssetId, project.titleImageUrl),
        }
      : { title: project.title, synopsis: project.synopsis ?? undefined, coverUrl: project.coverUrl ?? undefined, titleImageUrl: project.titleImageUrl ?? undefined }
    : { title: "" };

  const patchProject = async (patch: {
    visibility?: typeof visibility;
    coverAssetId?: string | null;
    titleImageAssetId?: string | null;
    allowRemix?: boolean;
    gallery?: ProjectDetail["gallery"];
    languages?: ProjectDetail["languages"];
  }) => {
    if (metaLock.current) return;
    metaLock.current = true;
    setMetaBusy(true);
    try {
      if (!project) return;
      const updated = await api.creatorUpdateProject(id, {
        ...patch,
        baseRevision: metaRevision.current || project.revision,
      });
      metaRevision.current = updated.revision;
      detailQuery.refetch();
      setMetaMsg("已保存");
    } catch (err) {
      setMetaMsg((err as Error).message || "保存失败");
      setVisibility(project?.visibility);
      setCoverAssetId(project?.coverAssetId);
      setTitleImageAssetId(project?.titleImageAssetId);
    } finally {
      metaLock.current = false;
      setMetaBusy(false);
    }
  };

  if (!open) return null;
  if (!project) {
    return (
      <PublishFrame
        inline={inline}
        title="发布作品"
        titleClassName="modal-title-brand"
        onClose={onClose}
        width={520}
      >
        <div className="graph-panel">
          <p className="graph-panel-hint">
            {detailQuery.error
              ? `加载失败:${(detailQuery.error as Error).message}`
              : "加载作品信息…"}
          </p>
        </div>
      </PublishFrame>
    );
  }
  return (
    <PublishFrame
      inline={inline}
      title="发布作品"
      titleClassName="modal-title-brand"
      onClose={onClose}
      width={520}
    >
      <div className="graph-panel">
        {inline && (
          <div className="publish-intro">
            <div>
              <div className="eyebrow">READY TO SHARE</div>
              <h2>{project.title}</h2>
              <p className="hint">
                {project.synopsis || "发布后，观众将从这里走进你的故事。"}
              </p>
            </div>
            <figure className="publish-title-preview">
              <PlayerTitlePreview
                className="publish-title-screen"
                meta={previewMeta}
                theme={project.theme}
                locale={showEn ? "en" : "zh"}
                branding={<BrandLogo wordmark variant="dark" />}
              />
              <figcaption>
                玩家看到的标题画面 · {project.theme?.name ?? "默认"}
                <small>
                  {showEn && hiddenLangs.includes(EN) ? "英文版还没对玩家开放,这里只是预览;玩家暂时看不到" : "主题在下次发布后对玩家生效"}
                </small>
                {hasEn ? (
                  <span className="style-segment publish-preview-lang" role="group" aria-label="预览语言">
                    {(
                      [
                        ["zh", "中文"],
                        ["en", "English"],
                      ] as const
                    ).map(([l, label]) => (
                      <button key={l} type="button" aria-pressed={previewLang === l} className={previewLang === l ? "active" : ""} onClick={() => setPreviewLang(l)}>
                        {label}
                      </button>
                    ))}
                  </span>
                ) : null}
              </figcaption>
            </figure>
          </div>
        )}
        <label className="graph-panel-hint">可见性</label>
        <Select<NonNullable<typeof visibility>>
          value={visibility ?? project.visibility}
          disabled={metaBusy || publish.isPending}
          onChange={(next) => {
            setVisibility(next);
            void patchProject({ visibility: next });
          }}
          options={Object.entries(VISIBILITY_LABELS).map(([v, label]) => ({
            value: v as NonNullable<typeof visibility>,
            label,
          }))}
        />

        <label className="graph-panel-hint" style={{ marginTop: 14 }}>
          封面(从项目图片资产选;未选时播放器用首个场景图或渐变底)
        </label>
        <div className="cover-grid">
          <button
            type="button"
            disabled={metaBusy || publish.isPending}
            className={`cover-cell${(coverAssetId === undefined ? project.coverAssetId : coverAssetId) === null ? " selected" : ""}`}
            onClick={() => {
              setCoverAssetId(null);
              void patchProject({ coverAssetId: null });
            }}
          >
            无封面
          </button>
          {images.map((f) => (
            <button
              type="button"
              key={`${f.assetId}:${f.variant ?? ""}`}
              disabled={metaBusy || publish.isPending}
              className={`cover-cell${(coverAssetId === undefined ? project.coverAssetId : coverAssetId) === f.assetId ? " selected" : ""}`}
              title={f.path}
              onClick={() => {
                setCoverAssetId(f.assetId);
                void patchProject({ coverAssetId: f.assetId });
              }}
            >
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={f.url ?? ""} alt={f.name} />
            </button>
          ))}
        </div>

        <label className="graph-panel-hint" style={{ marginTop: 14 }}>
          标题图(可选;作品名的位图字,透明底 PNG。选了以后标题画面画这张图,不再写标题文字)
        </label>
        <div className="cover-grid">
          <button
            type="button"
            disabled={metaBusy || publish.isPending}
            className={`cover-cell title-image-cell${(titleImageAssetId === undefined ? (project.titleImageAssetId ?? null) : titleImageAssetId) === null ? " selected" : ""}`}
            onClick={() => {
              setTitleImageAssetId(null);
              void patchProject({ titleImageAssetId: null });
            }}
          >
            用文字
          </button>
          {images.map((f) => (
            <button
              type="button"
              key={`title:${f.assetId}:${f.variant ?? ""}`}
              disabled={metaBusy || publish.isPending}
              className={`cover-cell title-image-cell${(titleImageAssetId === undefined ? project.titleImageAssetId : titleImageAssetId) === f.assetId ? " selected" : ""}`}
              title={f.path}
              onClick={() => {
                setTitleImageAssetId(f.assetId);
                void patchProject({ titleImageAssetId: f.assetId });
              }}
            >
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={f.url ?? ""} alt={f.name} />
            </button>
          ))}
        </div>

        <LanguageSettings
          id={id}
          project={project}
          images={images}
          disabled={metaBusy || publish.isPending}
          onLanguages={(languages) => patchProject({ languages })}
        />

        <label className="graph-panel-hint" style={{ marginTop: 14 }}>
          版本更新说明(可选)
        </label>
        <input
          className="graph-panel-textarea"
          style={{ height: 38 }}
          value={changelog}
          maxLength={2000}
          placeholder="如:第二幕视角线补完"
          onChange={(e) => setChangelog(e.target.value)}
        />

        <label className="publish-remix">
          <input
            type="checkbox"
            checked={project.allowRemix}
            disabled={metaBusy || publish.isPending}
            onChange={(e) =>
              void patchProject({ allowRemix: e.target.checked })
            }
          />
          <span>
            允许其他创作者改编<small>保留作者、来源与发布版本信息。</small>
          </span>
        </label>
        <GallerySettings
          value={project.gallery}
          disabled={metaBusy || publish.isPending}
          onChange={(gallery) => void patchProject({ gallery })}
        />
        <ChapterCheck id={id} project={project} open={open} />
        <PublishLanguageNote project={project} disabled={metaBusy || publish.isPending} onLanguages={(languages) => patchProject({ languages })} />
        {publish.error ? (
          <p className="form-error">{(publish.error as Error).message}</p>
        ) : null}
        {publish.isSuccess ? (
          <div className="publish-celebrate" role="status">
            <span className="celebrate-title">发布成功</span>
            <span className="celebrate-sub">
              v{publish.data.version} 已上线
              {publishedWith.length ? `(${publishedWith.map(langName).join("、")})` : ""}
              ，{VISIBILITY_DONE[project.visibility]}。之后再改草稿不会影响这个版本，改好了再发布一次就是新版本；新版本的玩家存档和旧版本分开。
            </span>
            <span className="celebrate-actions">
              <a className="btn btn-primary btn-sm" href={`/works/${id}/play`} target="_blank" rel="noreferrer">
                去看看
              </a>
              {project.visibility !== "private" && (
                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  onClick={() => {
                    void navigator.clipboard?.writeText(`${location.origin}/works/${id}/play`).then(() => setCopied(true));
                  }}
                >
                  {copied ? "已复制" : "复制作品链接"}
                </button>
              )}
            </span>
          </div>
        ) : null}
        {metaMsg ? <p className="graph-panel-hint">{metaMsg}</p> : null}

        {confirming ? (
          <PublishConfirm
            id={id}
            project={project}
            kind={confirming}
            busy={publish.isPending || offline.isPending}
            languages={project.languages?.targets.length ? publishedIn.map(langName) : []}
            onCancel={() => setConfirming(null)}
            onConfirm={() => {
              if (confirming === "publish") {
                setPublishedWith(project.languages?.targets.length ? publishedIn : []);
                setCopied(false);
                publish.mutate(changelog.trim() || undefined, { onSettled: () => setConfirming(null) });
              } else {
                offline.mutate(undefined, {
                  onSuccess: () => setMetaMsg("已下线:玩家暂时玩不到了,版本都还在,随时可以重新发布。"),
                  onSettled: () => setConfirming(null),
                });
              }
            }}
          />
        ) : (
          <div className="graph-panel-actions publish-actions publish-actions-main">
            <button
              type="button"
              className="graph-btn primary"
              disabled={publish.isPending || metaBusy || offline.isPending}
              onClick={() => setConfirming("publish")}
            >
              {project.status === "published" ? "发布新版本" : "发布"}
            </button>
            {project.status === "published" ? (
              <button
                type="button"
                className="graph-btn danger"
                disabled={offline.isPending || metaBusy || publish.isPending}
                onClick={() => setConfirming("offline")}
              >
                下线
              </button>
            ) : null}
          </div>
        )}
        <p className="graph-panel-hint" style={{ marginTop: 10 }}>
          发布即快照:此后编辑不影响已发布版本;再次发布生成新版本。
        </p>

        <ExportSection id={id} project={project} />
      </div>
    </PublishFrame>
  );
}

/**
 * 发布前的章节检查(ADR-064 D6):有章节时,每条线走得到的分镜都要分好章,否则服务端拦发布。
 * 这里提前列出来,点「定位」跳到那条线的画布并选中分镜。规则与服务端 chapterCoverageIssues 一致。
 */
function ChapterCheck({ id, project, open }: { id: string; project: ProjectDetail; open: boolean }) {
  const chapters = project.chapters ?? [];
  const { data, isLoading } = useQuery({
    queryKey: ["creator", "projects", id, "chapter-check", project.revision],
    enabled: open && chapters.length > 0,
    queryFn: async () => {
      const { storylines } = await api.creatorStorylines(id);
      const seen = new Set<string>();
      const out: Array<{ slug: string; line: string; nodeId: string; title: string }> = [];
      for (const l of storylines) {
        const g = await api.creatorProjectGraph(id, l.slug);
        if (!g.graph) continue;
        for (const x of unassignedReachable(g.graph, g.shots, g.choiceLines, chapters)) {
          if (seen.has(x.shotId)) continue;
          seen.add(x.shotId);
          out.push({ slug: l.slug, line: l.title, nodeId: x.nodeId, title: x.title });
        }
      }
      return out;
    },
  });
  if (chapters.length === 0) return null;
  if (isLoading) return <p className="graph-panel-hint">正在检查章节…</p>;
  if (!data || data.length === 0) return <p className="graph-panel-hint">章节:{chapters.length} 章,走得到的分镜都已分章。</p>;
  return (
    <div className="chapters-loose publish-chapter-check" role="alert">
      <span>{data.length} 个分镜还没分章,发布前要分好:</span>
      <ul>
        {data.slice(0, 8).map((x) => (
          <li key={`${x.slug}:${x.nodeId}`}>
            「{x.title}」· {x.line}{" "}
            <Link href={`/create/projects/${id}/graph?storyline=${encodeURIComponent(x.slug)}&focus=${encodeURIComponent(x.nodeId)}`}>定位</Link>
          </li>
        ))}
      </ul>
      {data.length > 8 && <span>还有 {data.length - 8} 个……</span>}
    </div>
  );
}

const SPOILER_LABELS: Record<ProjectDetail["gallery"]["spoiler"], string> = {
  hidden: "全隐藏:没走到的幕与结局只显示剪影和「？」",
  names: "只显示名称:没走到的幕显示剪影和名称",
  open: "全公开:所有画面与名称都可见",
};

/** 剧情回廊(ADR-053):开关与剧透档位;重新发布后对玩家生效 */
function GallerySettings({
  value,
  disabled,
  onChange,
}: {
  value: ProjectDetail["gallery"];
  disabled: boolean;
  onChange: (next: ProjectDetail["gallery"]) => void;
}) {
  return (
    <div className="publish-gallery">
      <label className="publish-remix">
        <input
          type="checkbox"
          checked={value.enabled}
          disabled={disabled}
          onChange={(e) => onChange({ ...value, enabled: e.target.checked })}
        />
        <span>
          开启剧情回廊<small>玩家可以在标题菜单、结束画面和游戏内菜单查看走过的剧情、收集结局，并从任一走过的幕重玩。</small>
        </span>
      </label>
      {value.enabled && (
        <>
          <label className="graph-panel-hint">剧透程度</label>
          <Select<ProjectDetail["gallery"]["spoiler"]>
            value={value.spoiler}
            disabled={disabled}
            ariaLabel="剧情回廊剧透程度"
            onChange={(spoiler) => onChange({ ...value, spoiler })}
            options={(Object.keys(SPOILER_LABELS) as ProjectDetail["gallery"]["spoiler"][]).map((v) => ({
              value: v,
              label: SPOILER_LABELS[v],
            }))}
          />
        </>
      )}
    </div>
  );
}

/** 电脑端导出(ADR-034 构建域 + ADR-047 通用壳):每个平台入队 → 轮询 → 下载链接;Mac 与 Windows 可并行。 */
const EXPORT_PLATFORMS = [
  { target: "macos-app", label: "Mac 应用", file: ".app.zip" },
  { target: "windows-app", label: "Windows 应用", file: ".zip(解压后运行 exe)" },
] as const;

function ExportSection({
  id,
  project,
}: {
  id: string;
  project: ProjectDetail;
}) {
  const createExport = useCreateProjectExport(id);
  const { data } = useProjectExports(id);
  const neverPublished = project.status === "draft";

  return (
    <div
      style={{
        marginTop: 18,
        borderTop: "1px solid var(--line)",
        paddingTop: 14,
      }}
    >
      <label className="graph-panel-hint">离线产物 · 电脑端独立应用</label>
      {neverPublished ? (
        <p className="graph-panel-hint">
          发布后可将版本快照导出为可分发的 Mac / Windows 应用。
        </p>
      ) : (
        EXPORT_PLATFORMS.map((p) => {
          const latest: ExportJob | undefined = data?.items.find((j) => j.target === p.target);
          const busy = latest?.status === "pending" || latest?.status === "running";
          return (
            <div key={p.target} style={{ display: "flex", gap: 8, alignItems: "center", marginTop: 8 }}>
              <button
                type="button"
                className="graph-btn"
                disabled={(createExport.isPending && createExport.variables?.target === p.target) || busy}
                onClick={() => createExport.mutate({ target: p.target }, { onError: () => undefined })}
              >
                导出 {p.label}
              </button>
              {latest ? (
                <ExportStatus job={latest} />
              ) : (
                <span className="graph-panel-hint">尚未导出过</span>
              )}
            </div>
          );
        })
      )}
      {createExport.error ? (
        <p className="form-error">{(createExport.error as Error).message}</p>
      ) : null}
    </div>
  );
}

function ExportStatus({ job }: { job: ExportJob }) {
  if (job.status === "pending" || job.status === "running") {
    return (
      <span className="graph-panel-hint">
        v{job.version} 构建中…(可在任务队列查看进度)
      </span>
    );
  }
  if (job.status === "failed") {
    return (
      <span className="form-error">
        v{job.version} 导出失败:{job.error ?? "未知原因"}
      </span>
    );
  }
  const mb =
    job.totalBytes != null
      ? ` · ${(job.totalBytes / 1048576).toFixed(1)} MB`
      : "";
  return (
    <span className="graph-panel-hint">
      v{job.version} 就绪 ·{" "}
      <a href={job.downloadUrl ?? ""} download>
        下载{job.target === "windows-app" ? " Windows 版" : " Mac 版"}
      </a>
      {mb}
      <span style={{ display: "block", fontSize: 11, opacity: 0.7 }}>
        {job.target === "windows-app"
          ? "未签名:Windows 可能提示「已保护你的电脑」,点「更多信息 → 仍要运行」"
          : "ad-hoc 签名:首次打开需右键 → 打开(或在终端 xattr -cr 清除隔离)"}
      </span>
    </span>
  );
}

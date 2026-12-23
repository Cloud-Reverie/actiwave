"use client";

/**
 * 发布前看一眼(ADR-094):故事走不走得通、画面和视频齐不齐、章节和语言,看完直接发布。
 * 只有走不通和章节没分好会拦;缺画面、缺视频只告诉玩家会看到什么。规则以服务端为准:发布被拦时照它给的地方列出来。
 */
import { useState, type ReactNode } from "react";
import Link from "next/link";
import { useQuery } from "@tanstack/react-query";
import { api, ApiError, useCreatorFrameWall, useOfflineProject, usePublishProject } from "@actiwave/api/react";
import type { ProjectDetail } from "@actiwave/api";
import type { PlayProblem } from "@actiwave/dsl";
import { IconCheck, IconInfo, IconX } from "@/components/icons";
import { EN, langName, publishedLanguages, useLocalization } from "@/lib/localization";
import { mediaStage } from "@/lib/media-wall";
import { usePathReport } from "@/lib/path-report";
import { countOf, problemHref } from "@/lib/play-problems";
import { unassignedReachable } from "../graph/chapter-view";
import type { ProjectPatch } from "./page";

/** 现在谁能玩到 */
const WHO: Record<ProjectDetail["visibility"], string> = {
  private: "只有你自己能玩",
  unlisted: "拿到链接的人都能玩",
  public: "谁都能玩，作品广场里也看得到",
};

export function PublishCheck({
  id,
  project,
  beforePublish,
  onSave,
}: {
  id: string;
  project: ProjectDetail;
  /** 把还没存的先存好;没存上就不发布 */
  beforePublish: () => Promise<boolean>;
  onSave: (patch: ProjectPatch) => Promise<boolean>;
}) {
  const publish = usePublishProject(id);
  const offline = useOfflineProject(id);
  const [asking, setAsking] = useState<"publish" | "offline" | null>(null);
  const [changelog, setChangelog] = useState("");
  const [waiting, setWaiting] = useState(false);
  const online = project.status === "published";
  const next = project.publishedVersion + 1;
  const busy = waiting || publish.isPending || offline.isPending;
  const blocked = publish.error instanceof ApiError ? publish.error.problems : [];

  const go = async () => {
    setWaiting(true);
    try {
      if (!(await beforePublish())) return;
      await publish.mutateAsync(changelog.trim() || undefined);
      setChangelog("");
    } catch {
      // 原因显示在下面
    } finally {
      setWaiting(false);
      setAsking(null);
    }
  };

  return (
    <aside className="panel publish-check" aria-label="发布前看一眼">
      <h2>发布前看一眼</h2>
      <ul>
        {blocked.length > 0 ? <ProblemItem id={id} problems={blocked} /> : <StoryItem id={id} />}
        <MediaItems id={id} />
        <ChapterItem id={id} project={project} />
        <LanguageItem id={id} project={project} onSave={onSave} />
      </ul>

      {publish.isSuccess && online ? (
        <PublishedNote id={id} project={project} version={publish.data.version} />
      ) : project.publishedVersion > 0 && !asking ? (
        <p className="publish-now">{online ? `现在上线的是第 ${project.publishedVersion} 版，${WHO[project.visibility]}。` : `第 ${project.publishedVersion} 版已经下线，玩家现在玩不到。`}</p>
      ) : null}
      {publish.error && blocked.length === 0 && (
        <p className="form-error" role="alert">
          没有发布成功：{(publish.error as Error).message}
        </p>
      )}
      {offline.error && (
        <p className="form-error" role="alert">
          没有下线成功：{(offline.error as Error).message}
        </p>
      )}

      {asking ? (
        <div className="publish-ask" role="alertdialog" aria-label={asking === "publish" ? "确认发布" : "确认下线"}>
          <b>{asking === "publish" ? `发布第 ${next} 版？` : "下线这部作品？"}</b>
          <p>
            {asking === "publish"
              ? project.visibility === "public"
                ? "发布后会出现在作品广场，谁都能玩。"
                : "发布后，拿到链接的人都能玩，不会出现在作品广场。"
              : "下线以后玩家就玩不到了。发布过的版本都留着，随时可以重新发布。"}
          </p>
          <div>
            <button type="button" className={`btn btn-sm ${asking === "publish" ? "btn-primary" : "btn-danger"}`} disabled={busy} onClick={() => (asking === "publish" ? void go() : offline.mutate(undefined, { onSettled: () => setAsking(null), onSuccess: () => publish.reset() }))}>
              {busy ? "请稍等…" : asking === "publish" ? "确认发布" : "确认下线"}
            </button>
            <button type="button" className="btn btn-secondary btn-sm" disabled={busy} onClick={() => setAsking(null)}>
              再想想
            </button>
          </div>
        </div>
      ) : (
        <>
          {project.publishedVersion > 0 && (
            <label className="publish-changelog">
              <span>这一版改了什么（可以不写）</span>
              <input value={changelog} maxLength={2000} placeholder="比如：补完了第二条结局" onChange={(e) => setChangelog(e.target.value)} />
            </label>
          )}
          <button type="button" className="btn btn-primary publish-go" disabled={busy} onClick={() => (project.visibility === "private" ? void go() : setAsking("publish"))}>
            {busy ? "正在发布…" : `发布第 ${next} 版`}
          </button>
          <small className="publish-foot">
            发布后继续改草稿，玩家看到的还是这一版。
            {online && (
              <button type="button" className="text-link" disabled={busy} onClick={() => setAsking("offline")}>
                下线作品
              </button>
            )}
          </small>
        </>
      )}
    </aside>
  );
}

type Tone = "ok" | "info" | "bad" | "wait";

function Item({ tone, title, children }: { tone: Tone; title: ReactNode; children?: ReactNode }) {
  return (
    <li className={tone}>
      <i aria-hidden>{tone === "ok" ? <IconCheck size={16} /> : tone === "bad" ? <IconX size={16} /> : <IconInfo size={16} />}</i>
      <div>
        <b>{title}</b>
        {children}
      </div>
    </li>
  );
}

function ProblemItem({ id, problems }: { id: string; problems: PlayProblem[] }) {
  return (
    <Item tone="bad" title={`有${countOf(problems.length, "处")}要先改好`}>
      <ol>
        {problems.slice(0, 6).map((p, i) => (
          <li key={i}>
            {p.title}{" "}
            <Link className="text-link" href={problemHref(id, p.target)}>
              {p.action}
            </Link>
          </li>
        ))}
      </ol>
      {problems.length > 6 && <small>还有 {problems.length - 6} 处，改完这些再看。</small>}
    </Item>
  );
}

/** 每一条路都走到结局才算走得通(和「路径表」同一份计算) */
function StoryItem({ id }: { id: string }) {
  const { playdata, run } = usePathReport(id);
  if (playdata.error) {
    const problems = playdata.error instanceof ApiError ? playdata.error.problems : [];
    if (problems.length > 0) return <ProblemItem id={id} problems={problems} />;
    return (
      <Item tone="bad" title="故事还走不通">
        <small>{(playdata.error as Error).message}</small>
      </Item>
    );
  }
  if (run.state === "failed")
    return (
      <Item tone="info" title="没算出故事走不走得通">
        <small>发布前自己试玩一遍吧。</small>
      </Item>
    );
  if (run.state !== "done") return <Item tone="wait" title="正在检查故事走不走得通" />;
  const { paths, truncated } = run.report;
  const lost = paths.filter((p) => p.outcome !== "ending").length;
  if (lost > 0)
    return (
      <Item tone="info" title={`有 ${lost} 条路走不到结局`}>
        <small>
          玩家走到那里会停住或绕圈，
          <Link className="text-link" href={`/create/projects/${id}/paths`}>
            去路径表看看
          </Link>
        </small>
      </Item>
    );
  return (
    <Item tone="ok" title="故事走得通">
      <small>{truncated ? `选法太多，查过的 ${paths.length} 条路都能走到结局` : `${paths.length} 条路都能走到结局`}</small>
    </Item>
  );
}

function MediaItems({ id }: { id: string }) {
  const wall = useCreatorFrameWall(id);
  if (wall.isLoading) return <Item tone="wait" title="正在检查画面" />;
  if (!wall.data) return null;
  const items = wall.data.items;
  if (items.length === 0) return null;
  const missing = items.filter((i) => mediaStage(i) === "missing").length;
  const still = items.filter((i) => mediaStage(i) === "framed").length;
  return (
    <>
      {missing > 0 ? (
        <Item tone="info" title={`${missing} 拍还没有画面`}>
          <small>
            玩家在这些地方只看到文字。
            <Link className="text-link" href={`/create/projects/${id}/frames`}>
              去做画面
            </Link>
          </small>
        </Item>
      ) : (
        <Item tone="ok" title={still > 0 ? `${items.length} 拍都有画面` : `${items.length} 拍都有视频`} />
      )}
      {still > 0 && (
        <Item tone="info" title={`${still} 拍还没有视频`}>
          <small>玩家会看到首帧，不影响发布。</small>
        </Item>
      )}
    </>
  );
}

/** 有章节时,走得到的分镜都要分好章(ADR-064 D6),否则服务端拦发布;规则和服务端 chapterCoverageIssues 一致 */
function ChapterItem({ id, project }: { id: string; project: ProjectDetail }) {
  const chapters = project.chapters ?? [];
  const { data, isLoading } = useQuery({
    queryKey: ["creator", "projects", id, "chapter-check", project.revision],
    enabled: chapters.length > 0,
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
  if (isLoading || !data) return isLoading ? <Item tone="wait" title="正在检查章节" /> : null;
  if (data.length === 0) return <Item tone="ok" title={`${chapters.length} 章都分好了`} />;
  return (
    <Item tone="bad" title={`${data.length} 个分镜还没分章`}>
      <ol>
        {data.slice(0, 6).map((x) => (
          <li key={`${x.slug}:${x.nodeId}`}>
            「{x.title}」（{x.line}）{" "}
            <Link className="text-link" href={`/create/projects/${id}/graph?storyline=${encodeURIComponent(x.slug)}&focus=${encodeURIComponent(x.nodeId)}`}>
              去分章
            </Link>
          </li>
        ))}
      </ol>
      {data.length > 6 && <small>还有 {data.length - 6} 个，分好以后才能发布。</small>}
    </Item>
  );
}

/** 这一版带哪些语言:加了却没开放的语言不进发布版本,网页、App 和导出的安装包里都没有;开放了的要译完才能发布 */
function LanguageItem({ id, project, onSave }: { id: string; project: ProjectDetail; onSave: (patch: ProjectPatch) => Promise<boolean> }) {
  const langs = project.languages;
  const live = Boolean(langs?.targets.some((t) => t.lang === EN && t.live));
  const { data: en } = useLocalization(id, EN, live);
  if (!langs || langs.targets.length === 0) return null;
  const { included, hidden } = publishedLanguages(langs);
  const names = (codes: string[]) => codes.map(langName).join("、");
  if (live && en && en.counts.missing > 0)
    return (
      <Item tone="bad" title={`${langName(EN)}还有 ${en.counts.missing} 条没译`}>
        <small>
          译完才能发布，或者先不对玩家开放。
          <Link className="text-link" href={`/create/projects/${id}/translate`}>
            去翻译
          </Link>
        </small>
      </Item>
    );
  if (hidden.length === 0) return <Item tone="ok" title={`这一版有${names(included)}`} />;
  return (
    <Item tone="info" title={`${names(hidden)}还没对玩家开放`}>
      <small>
        这一版只有{names(included)}。
        <button type="button" className="text-link" onClick={() => void onSave({ languages: { ...langs, targets: langs.targets.map((t) => (hidden.includes(t.lang) ? { ...t, live: true } : t)) } })}>
          对玩家开放
        </button>
      </small>
    </Item>
  );
}

function PublishedNote({ id, project, version }: { id: string; project: ProjectDetail; version: number }) {
  const [copied, setCopied] = useState(false);
  const url = `/works/${id}/play`;
  return (
    <div className="publish-done" role="status">
      <b>第 {version} 版发布好了</b>
      <p>{WHO[project.visibility]}。改好草稿再发布一次，就是下一版。</p>
      <div>
        <a className="btn btn-secondary btn-sm" href={url} target="_blank" rel="noreferrer">
          去看看
        </a>
        {project.visibility !== "private" && (
          <button type="button" className="btn btn-secondary btn-sm" onClick={() => void navigator.clipboard?.writeText(`${location.origin}${url}`).then(() => setCopied(true))}>
            {copied ? "复制好了" : "复制作品链接"}
          </button>
        )}
      </div>
    </div>
  );
}

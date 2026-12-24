"use client";

/**
 * 发布前看一眼(ADR-094):故事走不走得通、画面和视频齐不齐、章节和语言,看完直接发布。
 * 只有走不通、章节没分好、译文没译完会拦,拦着的时候发布按钮按不下去;缺画面、缺视频只告诉玩家会看到什么。
 * 规则以服务端为准:发布被拦时照它给的地方列出来。
 */
import { useCallback, useEffect, useState, type ReactNode } from "react";
import Link from "next/link";
import { useQuery } from "@tanstack/react-query";
import { api, ApiError, useCreatorFrameWall, useOfflineProject, usePublishProject } from "@actiwave/api/react";
import type { ProjectDetail } from "@actiwave/api";
import { activeRoute, routeHops, type PlayProblem } from "@actiwave/dsl";
import { IconCheck, IconInfo, IconX } from "@/components/icons";
import { EN, langName, publishedLanguages, useLocalization } from "@/lib/localization";
import { mediaStage } from "@/lib/media-wall";
import { usePathReport } from "@/lib/path-report";
import { countOf, problemHref } from "@/lib/play-problems";
import { unassignedReachable } from "../graph/chapter-view";
import { shotLookup } from "../route/route-view";
import { storyVerdict } from "./story-check";
import type { ProjectPatch } from "./page";

/** 现在谁能玩到 */
const WHO: Record<ProjectDetail["visibility"], string> = {
  private: "只有你自己能玩",
  unlisted: "拿到链接的人都能玩",
  public: "谁都能玩，作品广场里也看得到",
};

/** 一项检查:显示什么、有几处会拦住发布 */
interface Check {
  item: ReactNode;
  blocking: number;
}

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
  const story = useStoryCheck(id);
  const chapters = useChapterCheck(id, project);
  const language = useLanguageCheck(id, project, onSave);
  const blocking = story.blocking + chapters.blocking + language.blocking;
  // 在别的标签页里改好了,回到这里再查一遍,不然按钮一直按不下去
  const { refresh: recheckStory } = story;
  const { refresh: recheckLanguage } = language;
  useEffect(() => {
    if (blocking === 0) return;
    const again = () => {
      recheckStory();
      recheckLanguage();
    };
    window.addEventListener("focus", again);
    return () => window.removeEventListener("focus", again);
  }, [blocking, recheckStory, recheckLanguage]);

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
        {blocked.length > 0 && blocking === 0 ? <ProblemItem id={id} problems={blocked} /> : story.item}
        <MediaItems id={id} />
        {chapters.item}
        {language.item}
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
          <button type="button" className="btn btn-primary publish-go" disabled={busy || blocking > 0} onClick={() => (project.visibility === "private" ? void go() : setAsking("publish"))}>
            {busy ? "正在发布…" : blocking > 0 ? `先改好上面 ${blocking} 处` : `发布第 ${next} 版`}
          </button>
          <small className="publish-foot">
            {blocking === 0 ? "发布后继续改草稿，玩家看到的还是这一版。" : online ? `玩家现在看到的还是第 ${project.publishedVersion} 版，不受影响。` : null}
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

/** 每一种选法都走到结局才算走得通(和「路径表」「章节路线」同一份计算) */
function useStoryCheck(id: string): Check & { refresh: () => void } {
  const { playdata, run, refresh: rerun } = usePathReport(id);
  const refresh = useCallback(() => void rerun(), [rerun]);
  const problems = playdata.error instanceof ApiError ? playdata.error.problems : [];
  const verdict = playdata.data && (run.state === "done" || run.state === "failed") ? storyVerdict(playdata.data, run.state === "done" ? run.report : null) : null;
  // 说不清原因的报错(比如网络断了)不拦,交给发布时服务端判断
  const blocking = playdata.error ? problems.length : (verdict?.problems.length ?? 0);
  if (playdata.error)
    return {
      blocking,
      refresh,
      item:
        problems.length > 0 ? (
          <ProblemItem id={id} problems={problems} />
        ) : (
          <Item tone="bad" title="故事还走不通">
            <small>{(playdata.error as Error).message}</small>
          </Item>
        ),
    };
  if (!verdict) return { blocking, refresh, item: <Item tone="wait" title="正在检查故事走不走得通" /> };
  if (verdict.problems.length > 0)
    return {
      blocking,
      refresh,
      item: (
        <>
          {verdict.problems.slice(0, 5).map((p) => (
            <Item key={p.title} tone="bad" title={p.title}>
              <small>
                {p.detail}
                <Link className="text-link" href={problemHref(id, p.target)}>
                  {p.action}
                </Link>
              </small>
            </Item>
          ))}
          {verdict.problems.length > 5 && <Item tone="bad" title={`章节路线上还有${countOf(verdict.problems.length - 5, "处")}，改完这些再看`} />}
        </>
      ),
    };
  if (run.state === "failed")
    return {
      blocking,
      refresh,
      item: (
        <Item tone="info" title="没算出故事走不走得通">
          <small>发布前自己试玩一遍吧。</small>
        </Item>
      ),
    };
  const { lost, ways, truncated, routes, routed } = verdict;
  const notes = verdict.notes.map((p) => (
    <Item key={p.title} tone="info" title={p.title}>
      <small>
        {p.detail}
        <Link className="text-link" href={problemHref(id, p.target)}>
          {p.action}
        </Link>
      </small>
    </Item>
  ));
  if (lost > 0)
    return {
      blocking,
      refresh,
      item: (
        <>
          <Item tone="info" title={`有 ${lost.toLocaleString("en-US")} 种选法走不到结局`}>
            <small>
              玩家走到那里会停住或绕圈，
              <Link className="text-link" href={`/create/projects/${id}/paths`}>
                去路径表看看
              </Link>
            </small>
          </Item>
          {notes}
        </>
      ),
    };
  return {
    blocking,
    refresh,
    item: (
      <>
        {!routed && (
          <Item tone="ok" title="故事走得通">
            <small>{truncated ? "选法太多，没有全部查完；查过的都能走到结局" : `${ways.toLocaleString("en-US")} 种选法都能走到结局`}</small>
          </Item>
        )}
        {routes.map((r) => (
          <Item key={r.title} tone="ok" title={routes.length > 1 || !routed ? `「${r.title}」的章节路线走得通` : "章节路线走得通"}>
            <small>{r.orders}先后顺序，都能走到结局</small>
          </Item>
        ))}
        {notes}
      </>
    ),
  };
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
function useChapterCheck(id: string, project: ProjectDetail): Check {
  const chapters = project.chapters ?? [];
  const { data, isLoading } = useQuery({
    queryKey: ["creator", "projects", id, "chapter-check", project.revision],
    enabled: chapters.length > 0,
    // 分章是在别的页、别的标签页里改的:回来就再查一遍
    refetchOnWindowFocus: true,
    queryFn: async () => {
      const { storylines } = await api.creatorStorylines(id);
      const seen = new Set<string>();
      const out: Array<{ slug: string; line: string; nodeId: string; title: string }> = [];
      for (const l of storylines) {
        const g = await api.creatorProjectGraph(id, l.slug);
        if (!g.graph) continue;
        for (const x of unassignedReachable(g.graph, g.shots, g.choiceLines, chapters, routeHops(g.graph, activeRoute(g.route), shotLookup(g.shots)))) {
          if (seen.has(x.shotId)) continue;
          seen.add(x.shotId);
          out.push({ slug: l.slug, line: l.title, nodeId: x.nodeId, title: x.title });
        }
      }
      return out;
    },
  });
  if (chapters.length === 0 || (!data && !isLoading)) return { item: null, blocking: 0 };
  if (!data) return { item: <Item tone="wait" title="正在检查章节" />, blocking: 0 };
  if (data.length === 0) return { item: <Item tone="ok" title={`${chapters.length} 章都分好了`} />, blocking: 0 };
  return {
    blocking: data.length,
    item: (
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
    ),
  };
}

/** 这一版带哪些语言:加了却没开放的语言不进发布版本,网页、App 和导出的安装包里都没有;开放了的要译完才能发布 */
function useLanguageCheck(id: string, project: ProjectDetail, onSave: (patch: ProjectPatch) => Promise<boolean>): Check & { refresh: () => void } {
  const langs = project.languages;
  const live = Boolean(langs?.targets.some((t) => t.lang === EN && t.live));
  const { data: en, refetch } = useLocalization(id, EN, live);
  const refresh = useCallback(() => void (live && refetch()), [live, refetch]);
  if (!langs || langs.targets.length === 0) return { item: null, blocking: 0, refresh };
  const { included, hidden } = publishedLanguages(langs);
  const names = (codes: string[]) => codes.map(langName).join("、");
  if (live && en && en.counts.missing > 0)
    return {
      blocking: 1,
      refresh,
      item: (
        <Item tone="bad" title={`${langName(EN)}还有 ${en.counts.missing} 条没译`}>
          <small>
            译完才能发布，或者先不对玩家开放。
            <Link className="text-link" href={`/create/projects/${id}/translate`}>
              去翻译
            </Link>
          </small>
        </Item>
      ),
    };
  if (hidden.length === 0) return { item: <Item tone="ok" title={`这一版有${names(included)}`} />, blocking: 0, refresh };
  return {
    blocking: 0,
    refresh,
    item: (
      <Item tone="info" title={`${names(hidden)}还没对玩家开放`}>
        <small>
          这一版只有{names(included)}。
          <button type="button" className="text-link" onClick={() => void onSave({ languages: { ...langs, targets: langs.targets.map((t) => (hidden.includes(t.lang) ? { ...t, live: true } : t)) } })}>
            对玩家开放
          </button>
        </small>
      </Item>
    ),
  };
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

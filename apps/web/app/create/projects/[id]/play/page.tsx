"use client";
/**
 * 创作端草稿试玩页(ADR-028):实时读库的 playdata → ActiwavePlayer。
 * 存档 tag=draft(与已发布版本隔离)。
 * 还不能玩时(ADR-094):要改的地方一条条写成人话,点过去改;只是有几处没接完的,可以先玩写好的部分。
 * 从章节路线上的某一处开始试玩时(ADR-097)直接进那一章:存档和进度只留在这一次里,不碰原来的。
 * 顶部调试条:作品加了英文等语言时切试玩语言(ADR-074);「变量」面板可看当前变量并改值跳测(整改计划 3.1)。
 */
import { useParams, useRouter, useSearchParams } from "next/navigation";
import { useQuery } from "@tanstack/react-query";
import { api, ApiError } from "@actiwave/api/client";
import { useMarkProgress } from "@actiwave/api/react";
import type { PlayProblem } from "@actiwave/dsl";
import { bundleProblems } from "@actiwave/runtime-core";
import {
  ActiwavePlayer,
  createLocalStorageSaveStorage,
  createMemorySaveStorage,
} from "@actiwave/runtime-react";
import { BrandLogo } from "@/components/brand-logo";
import { countOf, problemHref } from "@/lib/play-problems";
import { getPlayFrom, type PlayFrom } from "@/lib/play-from";
import Link from "next/link";
import { Suspense, useEffect, useMemo, useState } from "react";
import { Loading } from "@/components/loading";
import { PlaytestDebug } from "@/components/playtest-vars";

export default function DraftPlayPage() {
  return (
    <Suspense fallback={<Loading />}>
      <DraftPlay />
    </Suspense>
  );
}

function DraftPlay() {
  const params = useParams<{ id: string }>();
  const id = typeof params?.id === "string" ? params.id : "";
  const router = useRouter();
  // 从章节路线上的某一处开始(ADR-097):那一刻的状态由章节路线页备好,放在这个标签页里
  const asked = useSearchParams().get("from") === "route";
  const [from, setFrom] = useState<PlayFrom | null | undefined>(undefined);
  useEffect(() => setFrom(asked ? getPlayFrom(id) : null), [asked, id]);
  const [again, setAgain] = useState(0);
  const memory = useMemo(() => createMemorySaveStorage(), [again]); // eslint-disable-line react-hooks/exhaustive-deps -- 重来一次就是一份新的

  const {
    data: bundle,
    isLoading,
    isFetching,
    isError,
    error,
    refetch,
  } = useQuery({
    queryKey: ["creator", "projects", id, "playdata"],
    queryFn: () => api.creatorPlaydata(id),
    enabled: id.length > 0,
    retry: false,
    refetchOnWindowFocus: false,
  });
  const [partial, setPartial] = useState(false);
  const loose = useMemo(() => {
    const found = bundle ? bundleProblems(bundle) : null;
    return found ? [...found.loose, ...found.route] : [];
  }, [bundle]);

  // 能从头玩到尾的草稿打开了一次:概览的「试玩」算做过(先玩写好的部分不算)
  const { mutate: mark } = useMarkProgress(id);
  const whole = Boolean(bundle) && loose.length === 0 && from === null;
  useEffect(() => {
    if (id && whole) mark({ action: "playtested" });
  }, [id, whole, mark]);

  if (!id)
    return (
      <main className="page">
        <p className="form-error">缺少作品 id</p>
      </main>
    );
  // 改完回来时缓存里还是上一次的结果:等最新的到了再说能不能玩
  if (from === undefined || isLoading || (isFetching && (isError || loose.length > 0) && !partial)) return <Loading />;
  if (isError || !bundle) {
    const problems = error instanceof ApiError ? error.problems : [];
    return <NotReady id={id} problems={problems} message={(error as Error | null)?.message} onRetry={() => void refetch()} />;
  }
  if (from)
    return (
      <ActiwavePlayer
        key={again}
        bundle={bundle}
        startAt={from.state}
        saveStorage={memory}
        onExit={() => router.push(from.back)}
        debug={(dbg) => <PlaytestDebug bundle={bundle} api={dbg} from={{ label: from.label, onAgain: () => setAgain((n) => n + 1), onBack: () => router.push(from.back) }} />}
      />
    );
  if (loose.length > 0 && !partial) {
    // 每条剧情线都有第一个分镜才玩得起来
    const playable = bundle.storylines.every((line) => {
      const start = line.graph.nodes.find((n) => n.kind === "start");
      return start && line.graph.edges.some((e) => e.from === start.id);
    });
    return <NotReady id={id} problems={loose} onRetry={() => void refetch()} onPlay={playable ? () => setPartial(true) : undefined} />;
  }

  return (
    <ActiwavePlayer
      branding={
        <Link href="/" aria-label="ActiWave 凌波首页">
          <BrandLogo wordmark variant="dark" />
        </Link>
      }
      bundle={bundle}
      saveStorage={createLocalStorageSaveStorage(id, "draft")}
      onExit={() => router.push(`/create/projects/${id}/overview`)}
      debug={(dbg) => <PlaytestDebug bundle={bundle} api={dbg} />}
    />
  );
}

function NotReady({ id, problems, message, onRetry, onPlay }: { id: string; problems: PlayProblem[]; message?: string; onRetry: () => void; onPlay?: () => void }) {
  return (
    <main className="play-problems">
      <div>
        <h1>{problems.length === 0 ? "暂时不能试玩" : onPlay ? `故事还有${countOf(problems.length, "处")}没接完` : `还差${countOf(problems.length, "处")}就能试玩`}</h1>
        <p>{problems.length === 0 ? message || "作品内容没有读出来，请稍后重试。" : onPlay ? "点右边的按钮直接过去改，也可以先玩写好的部分。" : "点右边的按钮直接过去改，改好再回来试玩。"}</p>
        {problems.length > 0 && (
          <ol>
            {problems.map((p, i) => (
              <li key={i}>
                <span>
                  <b>{p.title}</b>
                  <small>{p.detail}</small>
                </span>
                <Link href={problemHref(id, p.target)}>{p.action}</Link>
              </li>
            ))}
          </ol>
        )}
        <div className="play-problems-actions">
          {onPlay ? (
            <button type="button" className="primary" onClick={onPlay}>
              先玩写好的部分
            </button>
          ) : (
            <button type="button" className="primary" onClick={onRetry}>
              重新试玩
            </button>
          )}
          <Link href={`/create/projects/${id}/overview`}>返回概览</Link>
        </div>
      </div>
    </main>
  );
}

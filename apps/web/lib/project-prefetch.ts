"use client";

/**
 * 作品内页面的数据预取:切换侧栏(或手机底部标签栏)时让新页面直接用缓存画出来,
 * 只有数据真的变了的模块随后台重取更新,而不是整块内容区先换成「加载中…」再重画。
 *
 * - 进入作品后空闲时把各页首屏要的查询补齐一遍;指针移上、聚焦、按下某一项时再补一次该页的。
 * - 只补缓存里没有的(staleTime: Infinity):已有的数据一律不碰。作品结构、剧情、人物与场景是编辑器,
 *   关了聚焦重取就是怕后台数据盖掉未保存的编辑;预取若重取已有查询会绕过这层保护。
 * - 预取失败就把那条空查询删掉(没人在用时),页面挂载时照常自己取,不先显示一个预取留下的错误。
 */
import { api, creatorProjectQueries as q } from "@actiwave/api/react";
import { useQueryClient, type FetchQueryOptions, type QueryClient, type QueryKey } from "@tanstack/react-query";
import { useCallback, useEffect } from "react";
import { playdataQuery } from "./path-report";

export type ProjectTab = "overview" | "structure" | "codex" | "graph" | "frames" | "paths" | "translate" | "publish";

/** 只在缓存里没有这条数据时取;失败且没人在用时删掉空查询 */
export function fill<T, K extends QueryKey>(qc: QueryClient, options: FetchQueryOptions<T, Error, T, K>): Promise<T | undefined> {
  return qc.fetchQuery({ ...options, staleTime: Infinity }).catch(() => {
    const query = qc.getQueryCache().find({ queryKey: options.queryKey, exact: true });
    if (query && query.getObserversCount() === 0 && query.state.data === undefined) qc.removeQueries({ queryKey: options.queryKey, exact: true });
    return undefined;
  });
}

const TABS: Record<ProjectTab, (qc: QueryClient, id: string) => void> = {
  overview: (qc, id) => {
    void fill(qc, q.overview(id));
    void fill(qc, q.progress(id));
  },
  structure: (qc, id) => {
    void fill(qc, q.project(id));
    void fill(qc, q.variableUsage(id));
    void fill(qc, q.storylines(id));
    void fill(qc, q.codex(id));
  },
  codex: (qc, id) => {
    void fill(qc, q.codex(id));
    void fill(qc, q.codexAppearances(id));
  },
  graph: (qc, id) => {
    void fill(qc, q.project(id));
    void fill(qc, q.codex(id));
    void fill(qc, q.codexAppearances(id));
    // 画布默认打开第一条剧情线(与剧情页的 activeLine 取法一致);一条线都没有时页面会自己建主线
    void fill(qc, q.storylines(id)).then((view) => {
      const first = view?.storylines[0]?.slug;
      if (first) void fill(qc, q.graph(id, first));
    });
  },
  frames: (qc, id) => {
    void fill(qc, q.project(id));
    void fill(qc, q.frameWall(id));
    void fill(qc, q.progress(id));
  },
  paths: (qc, id) => {
    void fill(qc, q.project(id));
    void fill(qc, playdataQuery(id));
  },
  // 翻译页先要作品详情(加了哪些语言);译文视图要组装整部作品,不空闲预取,指到侧栏那一项时才取
  translate: (qc, id) => {
    void fill(qc, q.project(id)).then((project) => {
      const lang = project?.languages?.targets[0]?.lang;
      if (lang) void fill(qc, { queryKey: ["creator", "projects", id, "localizations", lang], queryFn: () => api.creatorLocalizations(id, lang) });
    });
  },
  publish: (qc, id) => void fill(qc, q.project(id)),
};

/** 空闲预取的页面:全部一级页面(路径表的试玩数据是整部作品的数据包,本地演示作品约 12KB,放在最后) */
const IDLE_TABS: ProjectTab[] = ["overview", "structure", "codex", "graph", "frames", "publish", "paths"];

const usableId = (id: string | null | undefined): id is string => !!id && id !== "new";

/** 返回「预取某一页」的函数,给侧栏与底部标签栏的链接挂在 pointerenter / focus / touchstart 上 */
export function usePrefetchProjectTab(projectId: string | null | undefined) {
  const qc = useQueryClient();
  return useCallback(
    (tab: ProjectTab) => {
      if (usableId(projectId)) TABS[tab](qc, projectId);
    },
    [qc, projectId],
  );
}

/** 进入一部作品后,等当前页面先取完、浏览器空闲时,把其他页首屏要的数据补齐 */
export function useIdlePrefetchProject(projectId: string | null | undefined) {
  const qc = useQueryClient();
  useEffect(() => {
    if (!usableId(projectId)) return;
    let idle: number | undefined;
    const run = () => {
      for (const tab of IDLE_TABS) TABS[tab](qc, projectId);
    };
    const timer = window.setTimeout(() => {
      if (typeof window.requestIdleCallback === "function") idle = window.requestIdleCallback(run, { timeout: 3000 });
      else run();
    }, 1500);
    return () => {
      window.clearTimeout(timer);
      if (idle !== undefined) window.cancelIdleCallback?.(idle);
    };
  }, [qc, projectId]);
}

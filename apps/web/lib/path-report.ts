"use client";
/**
 * 路径表计算(整改计划 3.1):取草稿试玩数据,在 Web Worker 里跑 runtime-core 穷举。
 * 路径表页与剧情分支画布共用;试玩数据的查询键与试玩页一致,保存后失效这个键即重算。
 */
import { useCallback, useEffect, useRef, useState } from "react";
import { queryOptions, useQuery } from "@tanstack/react-query";
import { api } from "@actiwave/api/client";
import type { PathReport, PlayBundle } from "@actiwave/runtime-core";

export const PATHS_MAX = 2000;

export const playdataQueryKey = (projectId: string) => ["creator", "projects", projectId, "playdata"] as const;
/** 草稿试玩数据的查询(键 + 取数);路径表页与侧栏预取共用 */
export const playdataQuery = (projectId: string) =>
  queryOptions({ queryKey: playdataQueryKey(projectId), queryFn: () => api.creatorPlaydata(projectId) });

export type PathRun =
  | { state: "idle" | "running" }
  | { state: "done"; report: PathReport; ms: number }
  | { state: "failed"; error: string };

export function usePathReport(projectId: string, enabled = true) {
  const playdata = useQuery({
    ...playdataQuery(projectId),
    enabled: enabled && projectId.length > 0,
    retry: false,
    refetchOnWindowFocus: false,
  });
  const [run, setRun] = useState<PathRun>({ state: "idle" });
  const worker = useRef<Worker | null>(null);

  const compute = useCallback((bundle: PlayBundle) => {
    worker.current?.terminate();
    const w = new Worker(new URL("./paths.worker.ts", import.meta.url));
    worker.current = w;
    const started = performance.now();
    setRun({ state: "running" });
    w.onmessage = (e: MessageEvent<{ ok: true; report: PathReport } | { ok: false; error: string }>) => {
      if (worker.current !== w) return;
      setRun(e.data.ok ? { state: "done", report: e.data.report, ms: Math.round(performance.now() - started) } : { state: "failed", error: e.data.error });
      w.terminate();
      worker.current = null;
    };
    w.onerror = (e) => {
      if (worker.current !== w) return;
      setRun({ state: "failed", error: e.message || "计算失败" });
      w.terminate();
      worker.current = null;
    };
    w.postMessage({ bundle, maxPaths: PATHS_MAX });
  }, []);

  useEffect(() => {
    if (playdata.data) compute(playdata.data);
  }, [playdata.data, compute]);
  useEffect(() => () => worker.current?.terminate(), []);

  /** 按最新草稿重算(重新取试玩数据;数据没变时直接重跑) */
  const refresh = useCallback(async () => {
    const r = await playdata.refetch();
    if (r.data) compute(r.data);
  }, [playdata, compute]);

  return { playdata, run, refresh };
}

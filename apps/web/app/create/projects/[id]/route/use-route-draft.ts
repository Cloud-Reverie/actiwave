"use client";

/**
 * 章节路线的编辑副本(ADR-095):改完停半秒自动存,一次只存一份,存的时候又改了就接着再存。
 * 没有「放弃」,所以留着撤销;别处改过了(409)就停下来问用哪一份,不悄悄盖掉。
 */
import { useCallback, useEffect, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { api, ApiError, creatorProjectQueries } from "@actiwave/api/react";
import type { ProjectGraph } from "@actiwave/api";
import type { ChapterRoute } from "@actiwave/dsl";
import { useUnsavedChanges } from "@/lib/unsaved-changes";

export type RouteSaveState = "saved" | "saving" | "failed" | "conflict";
const WAIT = 500;
const HISTORY = 50;

export function useRouteDraft(projectId: string, storyline: string, data: ProjectGraph | undefined, onSaved: () => void) {
  const qc = useQueryClient();
  const [route, setRoute] = useState<ChapterRoute | null>(null);
  const [ready, setReady] = useState(false);
  const [state, setState] = useState<RouteSaveState>("saved");
  const [error, setError] = useState<string | null>(null);
  const [past, setPast] = useState<Array<ChapterRoute | null>>([]);
  const now = useRef<ChapterRoute | null>(null);
  const version = useRef(-1);
  const dirty = useRef(false);
  const busy = useRef(false);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const saved = useRef(onSaved);
  saved.current = onSaved;

  const adopt = useCallback((next: ChapterRoute | null, at: number) => {
    now.current = next;
    version.current = at;
    dirty.current = false;
    setRoute(next);
    setState("saved");
    setError(null);
  }, []);

  // 第一次读到、或后台重取到更新的一份:手上没有没存的改动才换
  useEffect(() => {
    if (!data || dirty.current || busy.current || data.routeVersion <= version.current) return;
    adopt(data.route, data.routeVersion);
    setReady(true);
  }, [data, adopt]);

  const flush = useCallback(async () => {
    clearTimeout(timer.current);
    if (busy.current || !dirty.current) return;
    busy.current = true;
    setState("saving");
    while (dirty.current) {
      dirty.current = false;
      try {
        const res = await api.creatorSaveChapterRoute(projectId, { route: now.current, baseVersion: version.current }, storyline);
        version.current = res.routeVersion;
        qc.setQueryData<ProjectGraph>(creatorProjectQueries.graph(projectId, storyline).queryKey, (old) => (old ? { ...old, route: res.route, routeVersion: res.routeVersion } : old));
      } catch (err) {
        dirty.current = true;
        busy.current = false;
        setState(err instanceof ApiError && err.status === 409 ? "conflict" : "failed");
        setError(err instanceof Error ? err.message : "没有存上");
        return;
      }
    }
    busy.current = false;
    setState("saved");
    setError(null);
    saved.current();
  }, [projectId, storyline, qc]);

  const put = useCallback(
    (next: ChapterRoute | null) => {
      now.current = next;
      dirty.current = true;
      setRoute(next);
      setState((s) => (s === "conflict" ? s : "saving"));
      clearTimeout(timer.current);
      timer.current = setTimeout(() => void flush(), WAIT);
    },
    [flush],
  );

  /** 改一下;连着打字、拖动的同一处改动(key 相同)只留一步撤销 */
  const lastKey = useRef<string | undefined>(undefined);
  const change = useCallback(
    (next: ChapterRoute | null, key?: string) => {
      if (key === undefined || key !== lastKey.current) {
        const before = now.current;
        setPast((p) => [...p, before].slice(-HISTORY));
      }
      lastKey.current = key;
      put(next);
    },
    [put],
  );
  const undo = useCallback(() => {
    if (past.length === 0) return;
    lastKey.current = undefined;
    setPast(past.slice(0, -1));
    put(past[past.length - 1]!);
  }, [past, put]);

  /** 别处改过:换成最新的一份,或者用手上这份盖过去 */
  const settle = useCallback(
    async (keep: "mine" | "theirs") => {
      try {
        const latest = await api.creatorProjectGraph(projectId, storyline);
        qc.setQueryData(creatorProjectQueries.graph(projectId, storyline).queryKey, latest);
        if (keep === "theirs") {
          setPast([]);
          adopt(latest.route, latest.routeVersion);
        } else {
          version.current = latest.routeVersion;
          await flush();
        }
      } catch (err) {
        setError(err instanceof Error ? err.message : "没有读到最新的一份");
      }
    },
    [projectId, storyline, qc, adopt, flush],
  );

  // 离开这一页时把还没存的那一下存掉;没存上、有冲突的先问
  useEffect(() => () => void flush(), [flush]);
  useUnsavedChanges(state === "failed" || state === "conflict");

  return { route, ready, state, error, change, undo: past.length > 0 ? undo : null, retry: flush, settle };
}

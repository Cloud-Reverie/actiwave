"use client";

/**
 * 分镜页的自动保存(ADR-080):编辑会话(canvas-model 的 session)加上定时器和请求。
 * - 停手约 1 秒发一批;同一时间只有一个请求在路上;回包后接着发攒下的。
 * - 失败(网络、服务端 5xx):状态变红,同一批用同一个批次号退避重发;没发出的操作留在页面里,这时离开页面会提示。
 *   4xx(这一批本身不对)不重发:丢掉这一批,提示,再从服务端拉最新内容。
 * - 分镜放在全站共用的查询缓存里(键 [...creatorProjectsQueryRoot, 项目, "shot", slug]):
 *   别处写入的一方让它失效,页面重新拉取;切回前台也会重新拉取。拿到更新的内容就以它为基线,把没发出的操作在上面重放。
 * - 点「生成」、切换语言、离开页面之前先发完(flush)。
 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { Shot } from "@actiwave/dsl";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { api, ApiError } from "@actiwave/api/client";
import { creatorProjectsQueryRoot, type ShotDetail } from "@actiwave/api/react";
import {
  dismiss as dismissIn,
  edit,
  hasUnsaved,
  keepMineFor,
  openSession,
  rebase,
  recordServerStep as recordServerStepIn,
  redo as redoIn,
  settle,
  takeBatch,
  undo as undoIn,
  type EditSession,
  type OpOutcome,
  type ShotOp,
  joinShotDoc,
  splitShotDoc,
} from "@actiwave/canvas-model";
import { useUnsavedChanges } from "@/lib/unsaved-changes";

/** 停手多久后发出 */
export const SAVE_DEBOUNCE_MS = 1000;
const RETRY_STEPS_MS = [2000, 4000, 8000, 15000, 30000];

export type SaveStatus = "saved" | "pending" | "saving" | "failed";

export interface Refusal {
  op: ShotOp;
  outcome: OpOutcome;
}

export function shotQueryKey(projectId: string, slug: string) {
  return [...creatorProjectsQueryRoot, projectId, "shot", slug] as const;
}

const newBatchId = () => crypto.randomUUID();

/** 网络断了、服务端出错:重发;这一批本身被拒绝(4xx):不重发 */
const retryable = (err: unknown) => !(err instanceof ApiError) || err.status === 0 || err.status === 408 || err.status === 429 || err.status >= 500;

export function useShotSession(projectId: string, slug: string) {
  const qc = useQueryClient();
  const key = useMemo(() => shotQueryKey(projectId, slug), [projectId, slug]);
  const query = useQuery({
    queryKey: key,
    queryFn: () => api.creatorShotGet(projectId, slug),
    enabled: projectId.length > 0 && slug.length > 0,
    // 另一个标签页的改动:切回前台时拿到
    refetchOnWindowFocus: true,
  });

  const [session, setSessionState] = useState<EditSession | null>(null);
  const sessionRef = useRef<EditSession | null>(null);
  const setSession = useCallback((next: EditSession | null) => {
    sessionRef.current = next;
    setSessionState(next);
  }, []);
  /** 最近一次请求失败了,在等重发 */
  const [failed, setFailed] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const debounce = useRef<ReturnType<typeof setTimeout> | null>(null);
  const retryTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const retries = useRef(0);
  const sending = useRef<Promise<void> | null>(null);

  // 拿到服务端内容:第一次开会话;以后比手里新的就以它为基线重放
  useEffect(() => {
    const data = query.data;
    if (!data) return;
    const current = sessionRef.current;
    const doc = joinShotDoc(data.shot, data.board);
    if (!current || current.base.id !== data.shot.id) setSession(openSession(doc, data.revision));
    else if (data.revision > current.revision) setSession(rebase(current, doc, data.revision));
  }, [query.data, setSession]);

  /** 把确认过的内容写回共享缓存,别的页面和组件看到的是同一份 */
  const writeCache = useCallback(
    (s: EditSession) => {
      qc.setQueryData<ShotDetail>(key, (old) => (old && old.revision < s.revision ? { ...old, ...splitShotDoc(s.base), revision: s.revision } : old));
    },
    [qc, key],
  );

  /** 发一批(或重发在路上的那批);回包后有攒下的接着发 */
  const send = useCallback(async (): Promise<void> => {
    if (sending.current) return sending.current;
    const run = async () => {
      for (;;) {
        let s = sessionRef.current;
        if (!s) return;
        let batch = s.inflight;
        if (!batch) {
          const t = takeBatch(s, newBatchId());
          if (!t.batch) return;
          s = t.session;
          batch = t.batch;
          setSession(s);
        }
        try {
          const result = await api.creatorShotOps(projectId, slug, { batchId: batch.batchId, ops: batch.ops });
          retries.current = 0;
          setError(null);
          setFailed(false);
          const next = settle(sessionRef.current ?? s, { ...result, shot: joinShotDoc(result.shot, result.board) });
          setSession(next);
          writeCache(next);
        } catch (err) {
          const message = err instanceof Error ? err.message : "保存失败";
          if (!retryable(err)) {
            // 这一批本身不对:丢掉,提示,以服务端为准重新拉
            const cur = sessionRef.current;
            if (cur) setSession({ ...cur, inflight: undefined, rejections: [...cur.rejections, ...batch.ops.map((op, i) => ({ id: `x${cur.seq}-${i}`, op, rule: "shape", message }))], seq: cur.seq + 1 });
            setError(message);
            void qc.invalidateQueries({ queryKey: key });
            return;
          }
          setError(message);
          setFailed(true);
          const wait = RETRY_STEPS_MS[Math.min(retries.current, RETRY_STEPS_MS.length - 1)]!;
          retries.current += 1;
          if (retryTimer.current) clearTimeout(retryTimer.current);
          retryTimer.current = setTimeout(() => void send(), wait);
          return;
        }
      }
    };
    sending.current = run().finally(() => {
      sending.current = null;
    });
    return sending.current;
  }, [projectId, slug, qc, key, setSession, writeCache]);

  const schedule = useCallback(() => {
    if (debounce.current) clearTimeout(debounce.current);
    debounce.current = setTimeout(() => {
      debounce.current = null;
      void send();
    }, SAVE_DEBOUNCE_MS);
  }, [send]);

  /** 先把攒下的全部发完(生成、切换语言、离开之前);发不出去时返回 false */
  const flush = useCallback(async (): Promise<boolean> => {
    if (debounce.current) {
      clearTimeout(debounce.current);
      debounce.current = null;
    }
    for (let i = 0; i < 5; i++) {
      const s = sessionRef.current;
      if (!s || !hasUnsaved(s)) return true;
      await send();
      const after = sessionRef.current;
      if (after && after.inflight && !sending.current) return false; // 失败了,在等重发
    }
    return !sessionRef.current || !hasUnsaved(sessionRef.current);
  }, [send]);

  /** 生成之前:把攒下的改动发完,拿到服务端确认过的版本号;发不出去返回 null */
  const readyRevision = useCallback(async (): Promise<number | null> => {
    const ok = await flush();
    return ok && sessionRef.current ? sessionRef.current.revision : null;
  }, [flush]);
  /** 服务端说版本对不上(别处刚改过):拉最新内容,把手里没发出的改动在上面重放 */
  const catchUp = useCallback(async (): Promise<void> => {
    const data = await qc.fetchQuery({ queryKey: key, queryFn: () => api.creatorShotGet(projectId, slug), staleTime: 0 });
    const cur = sessionRef.current;
    if (cur && data.revision > cur.revision) setSession(rebase(cur, joinShotDoc(data.shot, data.board), data.revision));
  }, [qc, key, projectId, slug, setSession]);

  const after = useCallback(
    (r: { session: EditSession; refused: Refusal[] }) => {
      setSession(r.session);
      if (hasUnsaved(r.session)) schedule();
      return r.refused;
    },
    [schedule, setSession],
  );

  /** 页面上的一次改动;undoKey 相同的连续改动(打字)并成撤销的一步 */
  const apply = useCallback(
    (ops: readonly ShotOp[], undoKey?: string): Refusal[] => {
      const s = sessionRef.current;
      if (!s) return [];
      return after(edit(s, ops, undoKey ? { undoKey } : {}));
    },
    [after],
  );
  /** 按最新的画面内容拼操作再执行(弹层里连续打字时,旧值总是取刚应用完的那一版) */
  const change = useCallback(
    (build: (view: Shot) => ReadonlyArray<ShotOp | undefined>, undoKey?: string): Refusal[] => {
      const s = sessionRef.current;
      if (!s) return [];
      const ops = build(s.view).filter((o): o is ShotOp => o !== undefined);
      if (ops.length === 0) return [];
      return after(edit(s, ops, undoKey ? { undoKey } : {}));
    },
    [after],
  );
  /** 这个页面发起、服务端已经写入的操作(AI 写提示词):放进撤销栈,内容由 catchUp 拿到 */
  const recordServerStep = useCallback(
    (ops: readonly ShotOp[]) => {
      if (sessionRef.current) setSession(recordServerStepIn(sessionRef.current, ops));
    },
    [setSession],
  );
  const undo = useCallback(() => (sessionRef.current ? after(undoIn(sessionRef.current)) : []), [after]);
  const redo = useCallback(() => (sessionRef.current ? after(redoIn(sessionRef.current)) : []), [after]);
  const keepMine = useCallback((id: string) => (sessionRef.current ? after(keepMineFor(sessionRef.current, id)) : []), [after]);
  const dismiss = useCallback(
    (id: string) => {
      if (sessionRef.current) setSession(dismissIn(sessionRef.current, id));
    },
    [setSession],
  );
  /** 恢复到某个恢复点之后:以服务端回来的内容重开会话(撤销栈清空,恢复本身靠恢复点撤回) */
  const reset = useCallback(
    (detail: { shot: ShotDetail["shot"]; board: ShotDetail["board"]; revision: number }) => {
      setSession(openSession(joinShotDoc(detail.shot, detail.board), detail.revision));
      qc.setQueryData<ShotDetail>(key, (old) => (old ? { ...old, shot: detail.shot, board: detail.board, revision: detail.revision } : old));
      setFailed(false);
      setError(null);
    },
    [qc, key, setSession],
  );

  // 离开页面:保存失败、还有没发出的改动时提示;平时离开前把攒下的发出去
  const unsaved = session ? hasUnsaved(session) : false;
  useUnsavedChanges(unsaved && failed);
  useEffect(() => {
    if (!unsaved) return;
    const onUnload = (e: BeforeUnloadEvent) => {
      void send();
      e.preventDefault();
      e.returnValue = "";
    };
    window.addEventListener("beforeunload", onUnload);
    return () => window.removeEventListener("beforeunload", onUnload);
  }, [unsaved, send]);
  useEffect(
    () => () => {
      if (debounce.current) clearTimeout(debounce.current);
      if (retryTimer.current) clearTimeout(retryTimer.current);
      // 页面内跳走:把攒下的发出去(请求不随组件卸载取消)
      const s = sessionRef.current;
      if (s && hasUnsaved(s)) void send();
    },
    [send],
  );

  return {
    query,
    session,
    entities: query.data?.entities ?? [],
    status: (!session || !hasUnsaved(session) ? "saved" : failed ? "failed" : session.inflight ? "saving" : "pending") as SaveStatus,
    error,
    apply,
    change,
    undo,
    redo,
    keepMine,
    dismiss,
    flush,
    readyRevision,
    catchUp,
    recordServerStep,
    reset,
    canUndo: (session?.undo.length ?? 0) > 0,
    canRedo: (session?.redo.length ?? 0) > 0,
  };
}

export type ShotSession = ReturnType<typeof useShotSession>;

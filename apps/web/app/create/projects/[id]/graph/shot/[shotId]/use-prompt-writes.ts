"use client";

/**
 * AI 写提示词(分镜改版第 2B 期,方案「提示词：来源自动标出，AI 写可选模型」):页面级的状态,关掉弹层也继续写。
 * - 开始前先把攒下的改动发完(AI 读的是库里的内容,写回时拿开始时读到的值当旧值比);
 * - 服务端写好后直接写进库,页面拉最新内容,再把写入的那个操作放进撤销栈(⌘Z 退回上一版);
 * - 写的时候这段被别处改过:服务端不写,这里提示;拍或节点不在了同样提示;
 * - 停止:请服务端停下,正在等的请求回来是「停了」,什么都不写。
 * 用哪个模型不在请求里带:服务端按作品选的写提示词模型,没选用后台路由上的。
 */
import { useCallback, useMemo, useRef, useState } from "react";
import { api } from "@actiwave/api/client";
import type { PromptWriteTarget, TextModelOption } from "@actiwave/api";
import type { ShotOp } from "@actiwave/canvas-model";

export type PromptWriteMode = "write" | "polish";

export interface PromptWriteState {
  writeId: string;
  mode: PromptWriteMode;
}

export interface PromptWrites {
  /** 这一处是不是正在写 */
  stateOf: (target: PromptWriteTarget) => PromptWriteState | undefined;
  start: (target: PromptWriteTarget, mode: PromptWriteMode) => void;
  stop: (target: PromptWriteTarget) => void;
}

/** 弹层里提示词编辑器要的:AI 写的状态和入口、写提示词的模型(整部作品一个)、字数上限 */
export interface PromptEnv {
  writes: PromptWrites;
  /** 后台开放给创作者选的文本模型;undefined = 还没读到或读不到 */
  models: readonly TextModelOption[] | undefined;
  /** 作品选的写提示词模型(模型标识;不在列表里了算没选,已下线的照样列出,显示灰色) */
  workModelKey: string | undefined;
  /** 改作品选的写提示词模型;undefined = 跟后台默认 */
  choose: (modelKey: string | undefined) => void;
  choosing: boolean;
  /** 拍的视频提示词字数上限:这一拍会用的视频模型的;模型还没读到时 undefined */
  videoLimit: (beatId: string) => { max: number; model: string } | undefined;
}

export const promptWriteKey = (t: PromptWriteTarget) => (t.kind === "beat" ? `beat:${t.beatId}` : `node:${t.nodeId}`);

export function usePromptWrites(opts: {
  projectId: string;
  shotId: string;
  readyRevision: () => Promise<number | null>;
  catchUp: () => Promise<void>;
  /** 服务端写入的操作放进撤销栈 */
  recordStep: (ops: ShotOp[]) => void;
  onNotice: (text: string) => void;
}): PromptWrites {
  const { projectId, shotId, readyRevision, catchUp, recordStep, onNotice } = opts;
  const [writes, setWrites] = useState<ReadonlyMap<string, PromptWriteState>>(new Map());
  const live = useRef(new Map<string, PromptWriteState>());
  const sync = () => setWrites(new Map(live.current));

  const start = useCallback(
    (target: PromptWriteTarget, mode: PromptWriteMode) => {
      const key = promptWriteKey(target);
      if (live.current.has(key)) return;
      const writeId = crypto.randomUUID();
      live.current.set(key, { writeId, mode });
      sync();
      const mine = () => live.current.get(key)?.writeId === writeId;
      void (async () => {
        try {
          const revision = await readyRevision();
          if (!mine()) return; // 发改动的时候就点了停止
          if (revision === null) {
            onNotice("改动还没存上，存好了再让 AI 写");
            return;
          }
          const res = await api.creatorPromptWrite(projectId, shotId, { writeId, target, mode });
          if (res.status === "applied") {
            await catchUp();
            recordStep([res.op]);
            if (res.warnings.length > 0) onNotice(res.warnings.join("；"));
          } else if (res.status === "conflict") {
            onNotice("AI 写好的时候，这段提示词刚在别处改过，没有替换；要用 AI 的就再点一次");
          } else if (res.status === "gone") {
            onNotice(target.kind === "beat" ? "这一拍已经不在了，AI 写的没有用上" : "这个节点已经不在了，AI 写的没有用上");
          }
        } catch (err) {
          onNotice(err instanceof Error && err.message ? `AI 没写成：${err.message}` : "AI 没写成，请重试");
        } finally {
          if (mine()) {
            live.current.delete(key);
            sync();
          }
        }
      })();
    },
    [projectId, shotId, readyRevision, catchUp, recordStep, onNotice],
  );

  const stop = useCallback(
    (target: PromptWriteTarget) => {
      const key = promptWriteKey(target);
      const st = live.current.get(key);
      if (!st) return;
      live.current.delete(key);
      sync();
      // 服务端那边停下;请求还没发出去的(还在发改动)这里已经不算数了
      void api.creatorPromptWriteCancel(projectId, st.writeId).catch(() => undefined);
    },
    [projectId],
  );

  const stateOf = useCallback((target: PromptWriteTarget) => writes.get(promptWriteKey(target)), [writes]);
  return useMemo(() => ({ stateOf, start, stop }), [stateOf, start, stop]);
}

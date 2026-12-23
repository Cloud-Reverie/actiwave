"use client";

/**
 * 按画布板生成(第 2A 期,方案「生成前的检查」):拍的「生成视频」和 AI 图片节点的「生成一轮」。
 * - 先把攒下的改动发完,带着服务端确认过的版本号去请求;版本对不上(别处刚改过)就拉最新内容再试一次。
 * - 服务端说要确认的,一次问一个(首尾帧和参考图用哪边、用不上的图带不带、一张图都不带要不要直接生成),
 *   回答攒起来再请求;「用哪边」记在这一拍上(画布板 prefer),是一次改动,不是这次请求的回答。
 * - 带上创作者手动选的扣费额度池(ADR-085,lib/pool-choice;不选 = 自动)。
 * - 受理后刷新画面与视频(视频状态)或这一镜的各轮候选。
 */
import { useCallback, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { api, ApiError } from "@actiwave/api/client";
import { creatorProjectsQueryRoot } from "@actiwave/api/react";
import type { BoardGenerateResult, GenAnswers, GenQuestion } from "@actiwave/api";
import { usePoolChoice } from "@/lib/pool-choice";

export type GenTarget = { kind: "beat"; beatId: string } | { kind: "node"; nodeId: string };

export interface GenAsk {
  target: GenTarget;
  question: GenQuestion;
  answers: GenAnswers;
}

export const genKey = (t: GenTarget) => (t.kind === "beat" ? `beat:${t.beatId}` : `node:${t.nodeId}`);

export function useBoardGenerate({
  projectId,
  shotId,
  readyRevision,
  catchUp,
  onNotice,
  onBlocked,
}: {
  projectId: string;
  shotId: string;
  readyRevision: () => Promise<number | null>;
  catchUp: () => Promise<void>;
  onNotice: (text: string) => void;
  /** 生成不了;nodeId = 首帧口上还没出图的那个节点(「先去出首帧」打开它) */
  onBlocked: (reason: string, nodeId?: string) => void;
}) {
  const qc = useQueryClient();
  const [ask, setAsk] = useState<GenAsk | null>(null);
  const [poolTypeId] = usePoolChoice();
  const [busy, setBusy] = useState<ReadonlySet<string>>(new Set());
  const busyRef = useRef(new Set<string>());

  const request = useCallback(
    (target: GenTarget, revision: number, answers: GenAnswers): Promise<BoardGenerateResult> => {
      const input = { revision, ...(Object.keys(answers).length > 0 ? { answers } : {}), ...(poolTypeId ? { poolTypeId } : {}) };
      return target.kind === "beat"
        ? api.creatorBeatVideo(projectId, shotId, target.beatId, input)
        : api.creatorNodeImage(projectId, shotId, target.nodeId, input);
    },
    [projectId, shotId, poolTypeId],
  );

  const run = useCallback(
    async (target: GenTarget, answers: GenAnswers = {}): Promise<void> => {
      const key = genKey(target);
      if (busyRef.current.has(key)) return;
      busyRef.current.add(key);
      setBusy(new Set(busyRef.current));
      setAsk(null);
      try {
        let result: BoardGenerateResult | undefined;
        for (let attempt = 0; attempt < 2 && !result; attempt++) {
          const revision = await readyRevision();
          if (revision === null) {
            onNotice("改动还没保存上，等保存好再生成");
            return;
          }
          try {
            result = await request(target, revision, answers);
          } catch (err) {
            if (err instanceof ApiError && err.status === 409 && attempt === 0) {
              await catchUp();
              continue;
            }
            throw err;
          }
        }
        if (!result) {
          onNotice("这一镜刚在别处改过，再点一次生成");
          return;
        }
        if (result.status === "confirm") {
          const question = result.questions[0];
          if (question) setAsk({ target, question, answers });
          return;
        }
        if (result.status === "blocked") {
          onBlocked(result.reason, result.nodeId);
          return;
        }
        const what = target.kind === "beat" ? "已开始生成视频" : `已开始出图（${result.assetIds.length} 张）`;
        onNotice(result.notices.length > 0 ? `${what}。${result.notices.join("；")}` : what);
        // 画面与视频带着各拍视频的状态(有进行中的就自己刷新);各轮候选同样
        void qc.invalidateQueries({ queryKey: [...creatorProjectsQueryRoot, projectId, target.kind === "beat" ? "frame-wall" : "node-rounds"] });
      } catch (err) {
        onNotice(err instanceof Error ? err.message : "生成没有受理，请重试");
      } finally {
        busyRef.current.delete(key);
        setBusy(new Set(busyRef.current));
      }
    },
    [readyRevision, request, catchUp, onNotice, onBlocked, qc, projectId],
  );

  /** 回答当前的问题,带着攒下的回答再请求 */
  const answer = useCallback(
    (extra: GenAnswers) => {
      if (!ask) return;
      void run(ask.target, { ...ask.answers, ...extra });
    },
    [ask, run],
  );
  /** 问题以外的回答(改了「用哪边」、换了模型):改完以后用同样的回答再请求 */
  const retry = useCallback(() => {
    if (!ask) return;
    void run(ask.target, ask.answers);
  }, [ask, run]);

  return { run, ask, answer, retry, cancel: () => setAsk(null), busy };
}

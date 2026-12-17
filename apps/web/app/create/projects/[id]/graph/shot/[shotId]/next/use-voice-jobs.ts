"use client";

/**
 * 对白配音(ADR-058)在新分镜页里的进度:挂在页面上,关掉弹层也继续(方案「主操作」:生成类任务关掉弹层也继续)。
 * 按台词 id 请求(ADR-080);请求前先把还没发出的改动发完,服务端按库里的台词出音频;
 * 音频就绪后收进作品,再把 { 音频, 生成时的台词 } 作为一次改动写进这一句。台词后来又改了的,显示「需要重新配音」。
 */
import { useCallback, useEffect, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { parseVoiceRef, type DialogueLine, type Shot } from "@actiwave/dsl";
import type { CodexEntityInfo } from "@actiwave/api";
import { api } from "@actiwave/api/client";
import { setOp, type ShotOp } from "@actiwave/canvas-model";
import { waitAudioUrl } from "@/components/voice-picker";

export type LineVoiceState = "done" | "stale" | "none" | "noVoice" | "running" | "failed";

export const LINE_VOICE_LABEL: Record<LineVoiceState, string> = {
  done: "已配音",
  stale: "需要重新配音",
  none: "未配音",
  noVoice: "缺音色",
  running: "配音中…",
  failed: "配音失败",
};

interface Job {
  state: "running" | "failed";
  error?: string;
}

const keyOf = (beatId: string, lineId: string) => `${beatId}#${lineId}`;

export function useVoiceJobs({
  projectId,
  shotId,
  entities,
  narratorVoice,
  flush,
  change,
}: {
  projectId: string;
  shotId: string;
  entities: readonly CodexEntityInfo[];
  narratorVoice: string | null | undefined;
  flush: () => Promise<boolean>;
  change: (build: (view: Shot) => ReadonlyArray<ShotOp | undefined>) => unknown;
}) {
  const qc = useQueryClient();
  const [jobs, setJobs] = useState<ReadonlyMap<string, Job>>(new Map());
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const player = useRef<HTMLAudioElement | null>(null);
  const alive = useRef(true);
  // 开发模式 StrictMode 会挂载、卸载、再挂载一次:挂载时要置回 true(P-105)
  useEffect(() => {
    alive.current = true;
    return () => void (alive.current = false);
  }, []);
  const changeRef = useRef(change);
  changeRef.current = change;

  const voiceOf = useCallback(
    (speaker: string): string | null => {
      const who = speaker.replace(/^@/, "").trim();
      if (who === "旁白") return narratorVoice && parseVoiceRef(narratorVoice) ? narratorVoice : null;
      const ent = entities.find((e) => e.name === who || e.slug === who);
      return ent?.voice && parseVoiceRef(ent.voice) ? ent.voice : null;
    },
    [entities, narratorVoice],
  );

  const stateOf = useCallback(
    (beatId: string, line: DialogueLine): { state: LineVoiceState; error?: string } => {
      const job = jobs.get(keyOf(beatId, line.id));
      if (job?.state === "running") return { state: "running" };
      if (job?.state === "failed") return { state: "failed", ...(job.error ? { error: job.error } : {}) };
      if (line.voice) return { state: line.voice.text === line.text ? "done" : "stale" };
      return { state: voiceOf(line.speaker) ? "none" : "noVoice" };
    },
    [jobs, voiceOf],
  );

  const follow = useCallback(
    async (accepted: ReadonlyArray<{ beatId: string; lineId: string; text: string; assetId: string }>) => {
      await Promise.all(
        accepted.map(async (a) => {
          const key = keyOf(a.beatId, a.lineId);
          try {
            await waitAudioUrl(projectId, a.assetId, 120_000);
            await api.creatorAdoptAsset(projectId, a.assetId);
            if (!alive.current) return;
            changeRef.current((view) => [setOp(view, { kind: "line", beat: a.beatId, line: a.lineId }, "voice", { asset: { assetId: a.assetId }, text: a.text })]);
            setJobs((m) => {
              const n = new Map(m);
              n.delete(key);
              return n;
            });
          } catch (err) {
            if (!alive.current) return;
            setJobs((m) => new Map(m).set(key, { state: "failed", error: err instanceof Error ? err.message : "配音失败" }));
          }
        }),
      );
      await qc.invalidateQueries({ queryKey: ["creator", "tasks"] });
    },
    [projectId, qc],
  );

  /** 给这几句配音:先把改动发完(服务端按库里的台词出音频) */
  const generate = useCallback(
    async (targets: ReadonlyArray<{ beatId: string; lineId: string }>) => {
      if (targets.length === 0) return;
      setError(null);
      setSubmitting(true);
      try {
        if (!(await flush())) throw new Error("还有改动没保存上，等保存好再配音");
        const res = await api.creatorGenerateVoices(projectId, shotId, [...targets]);
        setJobs((m) => {
          const n = new Map(m);
          for (const a of res.accepted) n.set(keyOf(a.beatId, a.lineId), { state: "running" });
          return n;
        });
        void follow(res.accepted);
      } catch (err) {
        setError(err instanceof Error ? err.message : "配音任务受理失败");
      } finally {
        setSubmitting(false);
      }
    },
    [flush, projectId, shotId, follow],
  );

  const play = useCallback(async (assetId: string) => {
    try {
      const st = await api.creatorGetAsset(projectId, assetId);
      if (!st.url) throw new Error("配音文件不可用");
      player.current ??= new Audio();
      player.current.src = st.url;
      await player.current.play();
    } catch (err) {
      setError(err instanceof Error ? err.message : "播放失败");
    }
  }, [projectId]);

  return { stateOf, voiceOf, generate, play, submitting, error, clearError: () => setError(null) };
}

export type VoiceJobs = ReturnType<typeof useVoiceJobs>;

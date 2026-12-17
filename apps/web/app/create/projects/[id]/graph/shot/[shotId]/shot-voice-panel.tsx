"use client";

/**
 * 对白配音(ADR-058):列出本镜每一句对白/旁白的配音状态,一键配全镜或逐句重做。
 * 配音按「已保存的分镜」取台词,所以草稿有改动时先保存;生成完成后自动采纳,
 * 把 { 音频资产, 生成时的台词 } 写进草稿对应行,保存草稿后生效。台词改过的行播放器不播,这里标「需要重新配音」。
 */
import { useEffect, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { parseVoiceRef, type DialogueLine, type Shot } from "@actiwave/dsl";
import type { CodexEntityInfo as EntityInfo } from "@actiwave/api";
import { api } from "@actiwave/api/client";
import { creatorProjectsQueryRoot } from "@actiwave/api/react";
import { VoicePicker, waitAudioUrl } from "@/components/voice-picker";

/** 按台词 id 认是哪一句(ADR-080):前面插一句、调了顺序,也不会配到另一句上 */
type LineKey = `${string}#${string}`;
const keyOf = (beatId: string, lineId: string): LineKey => `${beatId}#${lineId}`;

interface Job {
  assetId: string;
  text: string;
  state: "running" | "failed";
  error?: string;
}

export function ShotVoicePanel({
  projectId,
  shotSlug,
  shot,
  dirty,
  entities,
  narratorVoice,
  projectRevision,
  onApply,
}: {
  projectId: string;
  shotSlug: string;
  shot: Shot;
  /** 草稿有未保存改动:配音按已保存的台词生成,先保存 */
  dirty: boolean;
  entities: EntityInfo[];
  narratorVoice: string | null;
  projectRevision: number;
  /** 一句配音完成:写进草稿对应行 */
  onApply: (beatId: string, lineId: string, voice: NonNullable<DialogueLine["voice"]>) => void;
}) {
  const qc = useQueryClient();
  const [jobs, setJobs] = useState<Map<LineKey, Job>>(new Map());
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [savingNarrator, setSavingNarrator] = useState(false);
  const player = useRef<HTMLAudioElement | null>(null);
  const alive = useRef(true);
  // 开发模式 StrictMode 会挂载、卸载、再挂载一次:挂载时要置回 true,否则异步结果全被丢掉(P-105)
  useEffect(() => {
    alive.current = true;
    return () => void (alive.current = false);
  }, []);

  const voiceByName = new Map<string, string>();
  for (const e of entities) {
    if (e.voice && parseVoiceRef(e.voice)) {
      voiceByName.set(e.name, e.voice);
      voiceByName.set(e.slug, e.voice);
    }
  }
  const voiceOf = (speaker: string) => {
    const who = speaker.replace(/^@/, "").trim();
    return who === "旁白" ? (parseVoiceRef(narratorVoice) ? narratorVoice : null) : (voiceByName.get(who) ?? null);
  };

  const rows = shot.beats.flatMap((b, beatIndex) =>
    b.id
      ? b.dialogue.map((line, lineIndex) => {
          const key = keyOf(b.id!, line.id);
          const job = jobs.get(key);
          const status: "done" | "stale" | "none" = line.voice ? (line.voice.text === line.text ? "done" : "stale") : "none";
          return { key, beatId: b.id!, beatIndex, lineIndex, line, status, job, voice: voiceOf(line.speaker) };
        })
      : [],
  );
  const todo = rows.filter((r) => r.status !== "done" && r.voice && r.job?.state !== "running");
  const missingVoice = rows.filter((r) => r.status !== "done" && !r.voice);

  /** 受理后逐个等结果;就绪即采纳并写进草稿 */
  const follow = async (accepted: Array<{ beatId: string; lineId: string; text: string; assetId: string }>) => {
    await Promise.all(
      accepted.map(async (a) => {
        const key = keyOf(a.beatId, a.lineId);
        try {
          await waitAudioUrl(projectId, a.assetId, 120_000);
          await api.creatorAdoptAsset(projectId, a.assetId);
          if (!alive.current) return;
          onApply(a.beatId, a.lineId, { asset: { assetId: a.assetId }, text: a.text });
          setJobs((m) => { const n = new Map(m); n.delete(key); return n; });
        } catch (err) {
          if (!alive.current) return;
          setJobs((m) => new Map(m).set(key, { assetId: a.assetId, text: a.text, state: "failed", error: err instanceof Error ? err.message : "配音失败" }));
        }
      }),
    );
    await qc.invalidateQueries({ queryKey: ["creator", "tasks"] });
  };

  const generate = async (targets: Array<{ beatId: string; lineId: string }>) => {
    if (targets.length === 0) return;
    setError(null);
    setSubmitting(true);
    try {
      const res = await api.creatorGenerateVoices(projectId, shotSlug, targets);
      setJobs((m) => {
        const n = new Map(m);
        for (const a of res.accepted) n.set(keyOf(a.beatId, a.lineId), { assetId: a.assetId, text: a.text, state: "running" });
        return n;
      });
      void follow(res.accepted);
    } catch (err) {
      setError(err instanceof Error ? err.message : "配音任务受理失败");
    } finally {
      setSubmitting(false);
    }
  };

  const play = async (assetId: string) => {
    try {
      const st = await api.creatorGetAsset(projectId, assetId);
      if (!st.url) throw new Error("配音文件不可用");
      player.current ??= new Audio();
      player.current.src = st.url;
      await player.current.play();
    } catch (err) {
      setError(err instanceof Error ? err.message : "播放失败");
    }
  };

  const saveNarrator = async (voice: string | null) => {
    setSavingNarrator(true);
    setError(null);
    try {
      await api.creatorUpdateProject(projectId, { baseRevision: projectRevision, narratorVoice: voice });
      await qc.invalidateQueries({ queryKey: creatorProjectsQueryRoot });
    } catch (err) {
      setError(err instanceof Error ? err.message : "旁白音色保存失败");
    } finally {
      setSavingNarrator(false);
    }
  };

  return (
    <div className="shot-voice">
      <div className="graph-panel-field">
        旁白音色（整部作品的旁白都用它）
        <VoicePicker projectId={projectId} value={narratorVoice} disabled={savingNarrator} onChange={(v) => void saveNarrator(v)} />
      </div>
      <p className="graph-panel-hint dim">人物的音色在「人物与场景」里每张人物卡上设置。</p>

      <div className="graph-panel-actions">
        <button
          type="button"
          className="graph-btn primary"
          disabled={dirty || submitting || todo.length === 0}
          title={dirty ? "配音按已保存的台词生成，先保存草稿" : undefined}
          onClick={() => void generate(todo.map((r) => ({ beatId: r.beatId, lineId: r.line.id })))}
        >
          {submitting ? "受理中…" : todo.length ? `为 ${todo.length} 句配音` : "没有待配音的句子"}
        </button>
      </div>
      {dirty && <p className="graph-panel-hint">草稿有未保存的改动。配音按已保存的台词生成，先保存草稿。</p>}
      {missingVoice.length > 0 && (
        <p className="graph-panel-hint">有 {missingVoice.length} 句还没有音色，设好音色后才能配音。</p>
      )}
      {error && <p className="form-error">{error}</p>}

      <ol className="shot-voice-list">
        {rows.map((r) => (
          <li key={r.key} className={`shot-voice-row ${r.status}`}>
            <div className="shot-voice-line">
              <span className="shot-voice-where">
                第 {r.beatIndex + 1} 拍 · {r.line.speaker}
              </span>
              <span className="shot-voice-text">{r.line.text}</span>
            </div>
            <div className="shot-voice-ops">
              <span className="shot-voice-status">
                {r.job?.state === "running"
                  ? "配音中…"
                  : r.job?.state === "failed"
                    ? `失败：${r.job.error ?? ""}`
                    : r.status === "done"
                      ? "已配音"
                      : r.status === "stale"
                        ? "台词改过，需要重新配音"
                        : r.voice
                          ? "未配音"
                          : "缺音色"}
              </span>
              {r.line.voice && r.status === "done" && (
                <button type="button" className="graph-btn ghost" onClick={() => void play(r.line.voice!.asset.assetId)}>
                  播放
                </button>
              )}
              <button
                type="button"
                className="graph-btn ghost"
                disabled={dirty || submitting || !r.voice || r.job?.state === "running"}
                onClick={() => void generate([{ beatId: r.beatId, lineId: r.line.id }])}
              >
                {r.status === "none" ? "配音" : "重做"}
              </button>
            </div>
          </li>
        ))}
      </ol>
      {rows.length === 0 && <p className="graph-panel-hint">本镜还没有对白或旁白。</p>}
      <p className="graph-panel-hint dim">配音完成后写进草稿，保存草稿后在播放器里生效。</p>
    </div>
  );
}


"use client";

/**
 * 回响(ADR-063 C7):结局页「聆听回响」里的一到三句人物自白。
 * 文字直接改草稿(顶栏「保存」才落库);配音同对白配音(ADR-058):按已保存的分镜取台词,
 * 生成完成后自动采纳并写进草稿对应那一条,台词改过的标「需要重新配音」,播放器不播。
 */
import { useEffect, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { MAX_ECHOES, parseVoiceRef, type ShotEcho } from "@actiwave/dsl";
import type { CodexEntityInfo } from "@actiwave/api";
import { api } from "@actiwave/api/client";
import { Select } from "@/components/select";
import { AiDraftButton, AiDraftPreview, useAiDraft } from "@/components/ai-draft";
import { waitAudioUrl } from "@/components/voice-picker";

const MAX_ECHO_TEXT = 120;

interface Job {
  assetId: string;
  text: string;
  state: "running" | "failed";
  error?: string;
}

export function ShotEchoPanel({
  projectId,
  shotSlug,
  storyline,
  echoes,
  dirty,
  entities,
  onChange,
  onApplyVoice,
}: {
  projectId: string;
  shotSlug: string;
  storyline: string;
  echoes: ShotEcho[];
  /** 草稿有未保存改动:配音按已保存的台词生成,先保存 */
  dirty: boolean;
  entities: CodexEntityInfo[];
  /** 改了回响(空数组也传,由页面归一) */
  onChange: (next: ShotEcho[]) => void;
  /** 一条配音完成:写进草稿对应那一条(台词仍是生成时那句才挂) */
  onApplyVoice: (index: number, voice: NonNullable<ShotEcho["voice"]>) => void;
}) {
  const qc = useQueryClient();
  const [jobs, setJobs] = useState<Map<number, Job>>(new Map());
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const player = useRef<HTMLAudioElement | null>(null);
  const alive = useRef(true);
  // 开发模式 StrictMode 会挂载、卸载、再挂载一次:挂载时要置回 true,否则异步结果全被丢掉(P-105)
  useEffect(() => {
    alive.current = true;
    return () => void (alive.current = false);
  }, []);
  const ai = useAiDraft(() => api.creatorDraftEchoes(projectId, { shot: shotSlug, storyline }));

  const characters = entities.filter((e) => e.type === "character");
  const bySlug = new Map(entities.map((e) => [e.slug, e]));
  const voiceOf = (speaker: string) => {
    const v = bySlug.get(speaker)?.voice;
    return v && parseVoiceRef(v) ? v : null;
  };
  const rows = echoes.map((echo, index) => {
    const status: "done" | "stale" | "none" = echo.voice ? (echo.voice.text === echo.text ? "done" : "stale") : "none";
    return { index, echo, status, job: jobs.get(index), voice: voiceOf(echo.speaker) };
  });
  const todo = rows.filter((r) => r.status !== "done" && r.voice && r.echo.text.trim() && r.job?.state !== "running");

  const update = (index: number, patch: Partial<ShotEcho>) =>
    onChange(echoes.map((e, i) => (i === index ? { ...e, ...patch } : e)));
  const remove = (index: number) => {
    onChange(echoes.filter((_, i) => i !== index));
    setJobs(new Map());
  };

  const follow = async (accepted: Array<{ echo: number; text: string; assetId: string }>) => {
    await Promise.all(
      accepted.map(async (a) => {
        try {
          await waitAudioUrl(projectId, a.assetId, 120_000);
          await api.creatorAdoptAsset(projectId, a.assetId);
          if (!alive.current) return;
          onApplyVoice(a.echo, { asset: { assetId: a.assetId }, text: a.text });
          setJobs((m) => { const n = new Map(m); n.delete(a.echo); return n; });
        } catch (err) {
          if (!alive.current) return;
          setJobs((m) => new Map(m).set(a.echo, { assetId: a.assetId, text: a.text, state: "failed", error: err instanceof Error ? err.message : "配音失败" }));
        }
      }),
    );
    await qc.invalidateQueries({ queryKey: ["creator", "tasks"] });
  };

  const generate = async (indexes: number[]) => {
    if (indexes.length === 0) return;
    setError(null);
    setSubmitting(true);
    try {
      const res = await api.creatorGenerateEchoVoices(projectId, shotSlug, indexes);
      setJobs((m) => {
        const n = new Map(m);
        for (const a of res.accepted) n.set(a.echo, { assetId: a.assetId, text: a.text, state: "running" });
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

  const nameOf = (slug: string) => bySlug.get(slug)?.name ?? slug;

  return (
    <div className="shot-voice shot-echo">
      <p className="graph-panel-hint">
        玩家打出这个结局后，结局页多一个「聆听回响」：几位人物各说一句心里话，有配音的带语音条。最多 {MAX_ECHOES} 条。
      </p>
      <AiDraftButton state={ai} title="AI 按结局内容、走到这里的选择与人物设定起草回响，先预览再采用" />
      <AiDraftPreview state={ai} heading="AI 草稿（采用后替换下面的回响，记得保存）" onAdopt={(d) => onChange(d.echoes.map((e) => ({ speaker: e.speaker, text: e.text })))}>
        {(d) => (
          <>
            {d.echoes.map((e, i) => (
              <div key={i} className="ai-draft-field">
                <span className="ai-draft-label">{nameOf(e.speaker)}</span>
                <span className="ai-draft-value">{e.text}</span>
              </div>
            ))}
            <span className="graph-panel-hint dim">{d.snippets ? `参考了 ${d.snippets} 处剧情片段` : "按结局与人物设定起草"}</span>
          </>
        )}
      </AiDraftPreview>

      {characters.length === 0 && <p className="graph-panel-hint">设定集里还没有人物，先在「人物与场景」里建人物。</p>}

      <ol className="shot-voice-list">
        {rows.map((r) => (
          <li key={r.index} className={`shot-voice-row shot-echo-row ${r.status}`}>
            <div className="shot-echo-head">
              <Select<string>
                size="sm"
                value={r.echo.speaker}
                ariaLabel={`第 ${r.index + 1} 条回响的说话人`}
                options={characters.map((e) => ({ value: e.slug, label: e.name }))}
                onChange={(speaker) => update(r.index, { speaker })}
              />
              <span className="graph-panel-hint dim">
                {r.echo.text.length}/{MAX_ECHO_TEXT}
              </span>
              <button type="button" className="graph-btn ghost" aria-label={`删除第 ${r.index + 1} 条回响`} onClick={() => remove(r.index)}>
                ✕
              </button>
            </div>
            <textarea
              className="graph-panel-textarea"
              rows={2}
              maxLength={MAX_ECHO_TEXT}
              placeholder="这个人物在结局之后想说的一句话，如：三年前我错过了一次，今夜不会了。"
              aria-label={`第 ${r.index + 1} 条回响的台词`}
              value={r.echo.text}
              onChange={(e) => update(r.index, { text: e.target.value })}
            />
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
                          ? "未配音（只显示文字）"
                          : "缺音色（在人物卡上设置）"}
              </span>
              {r.echo.voice && r.status === "done" && (
                <button type="button" className="graph-btn ghost" onClick={() => void play(r.echo.voice!.asset.assetId)}>
                  播放
                </button>
              )}
              <button
                type="button"
                className="graph-btn ghost"
                disabled={dirty || submitting || !r.voice || !r.echo.text.trim() || r.job?.state === "running"}
                title={dirty ? "配音按已保存的台词生成，先保存草稿" : undefined}
                onClick={() => void generate([r.index])}
              >
                {r.status === "none" ? "配音" : "重做"}
              </button>
            </div>
          </li>
        ))}
      </ol>
      {rows.length === 0 && <p className="graph-panel-hint">这个结局还没有回响。</p>}

      <div className="graph-panel-actions">
        <button
          type="button"
          className="graph-btn"
          disabled={echoes.length >= MAX_ECHOES || characters.length === 0}
          onClick={() => onChange([...echoes, { speaker: characters[0]!.slug, text: "" }])}
        >
          ➕ 加一条回响
        </button>
        <button
          type="button"
          className="graph-btn primary"
          disabled={dirty || submitting || todo.length === 0}
          title={dirty ? "配音按已保存的台词生成，先保存草稿" : undefined}
          onClick={() => void generate(todo.map((r) => r.index))}
        >
          {submitting ? "受理中…" : todo.length ? `为 ${todo.length} 条配音` : "没有待配音的回响"}
        </button>
      </div>
      {dirty && <p className="graph-panel-hint">草稿有未保存的改动。配音按已保存的台词生成，先保存草稿。</p>}
      {error && <p className="form-error">{error}</p>}
      <p className="graph-panel-hint dim">改动先落在草稿，顶栏「保存」才写入；配音完成后写进草稿，保存后在播放器里生效。</p>
    </div>
  );
}

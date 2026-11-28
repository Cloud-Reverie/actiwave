"use client";

/**
 * 章节结算编辑器(ADR-064 E3,设计稿「章节结算」):完成事件与「他人眼中的你」的评语。
 * 评语逐条编辑说话人、台词、条件与配音。单条件用选项出现条件同一个编辑器(ADR-057);
 * AI 起草出的组合条件(且、或、非)只显示读法,可以清掉重设。
 * 改动落在章节面板的草稿里,点「保存章节」整体写入。配音按已保存的章节取台词(先保存),
 * 完成后自动采纳、写进草稿那一条(台词还是生成时那句才挂),再保存生效;台词改过的标「需要重新配音」,播放器不播。
 */
import { useEffect, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { MAX_RECAP_QUOTES, RECAP_SHOWN_QUOTES, parseVoiceRef, type Chapter, type ChapterRecap, type Condition, type RecapQuote, type VariableDecl } from "@actiwave/dsl";
import type { CodexEntityInfo } from "@actiwave/api";
import { api } from "@actiwave/api/client";
import { Select } from "@/components/select";
import { AiDraftButton, AiDraftPreview, useAiDraft } from "@/components/ai-draft";
import { waitAudioUrl } from "@/components/voice-picker";
import { ConditionEditor } from "./condition-editor";
import { chapterOrdinal, conditionText, isLeafCondition, quoteVoiceStatus, speakersWithoutFallback } from "./chapter-view";

const MAX_EVENT = 60;
const MAX_QUOTE = 120;

interface VoiceJob {
  assetId: string;
  text: string;
  state: "running" | "failed";
  error?: string;
}

type Voice = NonNullable<RecapQuote["voice"]>;

/** 评语配音任务。挂在章节面板上,在章节列表与结算编辑器之间切换时不丢 */
export function useRecapVoices(projectId: string, onApply: (chapterId: string, quote: number, voice: Voice) => void) {
  const qc = useQueryClient();
  const [jobs, setJobs] = useState<Map<string, VoiceJob>>(new Map());
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const alive = useRef(true);
  const apply = useRef(onApply);
  useEffect(() => {
    apply.current = onApply;
  }, [onApply]);
  // 开发模式 StrictMode 会挂载、卸载、再挂载一次:挂载时要置回 true,否则异步结果全被丢掉(P-105)
  useEffect(() => {
    alive.current = true;
    return () => void (alive.current = false);
  }, []);
  const key = (chapterId: string, quote: number) => `${chapterId}:${quote}`;

  const follow = async (chapterId: string, accepted: Array<{ quote: number; text: string; assetId: string }>) => {
    await Promise.all(
      accepted.map(async (a) => {
        try {
          await waitAudioUrl(projectId, a.assetId, 120_000);
          await api.creatorAdoptAsset(projectId, a.assetId);
          if (!alive.current) return;
          apply.current(chapterId, a.quote, { asset: { assetId: a.assetId }, text: a.text });
          setJobs((m) => {
            const n = new Map(m);
            n.delete(key(chapterId, a.quote));
            return n;
          });
        } catch (err) {
          if (!alive.current) return;
          setJobs((m) => new Map(m).set(key(chapterId, a.quote), { assetId: a.assetId, text: a.text, state: "failed", error: err instanceof Error ? err.message : "配音失败" }));
        }
      }),
    );
    await qc.invalidateQueries({ queryKey: ["creator", "tasks"] });
  };

  const generate = async (chapterId: string, quotes: number[]) => {
    if (quotes.length === 0) return;
    setError(null);
    setSubmitting(true);
    try {
      const res = await api.creatorGenerateRecapVoices(projectId, chapterId, quotes);
      setJobs((m) => {
        const n = new Map(m);
        for (const a of res.accepted) n.set(key(chapterId, a.quote), { assetId: a.assetId, text: a.text, state: "running" });
        return n;
      });
      void follow(chapterId, res.accepted);
    } catch (err) {
      setError(err instanceof Error ? err.message : "配音任务受理失败");
    } finally {
      setSubmitting(false);
    }
  };

  /** 删了评语(序号会挪动)时清掉这一章没跑完的记录 */
  const clearChapter = (chapterId: string) =>
    setJobs((m) => new Map([...m].filter(([k]) => !k.startsWith(`${chapterId}:`))));

  return { job: (chapterId: string, quote: number) => jobs.get(key(chapterId, quote)), generate, clearChapter, error, submitting };
}

export type RecapVoices = ReturnType<typeof useRecapVoices>;

export function RecapEditor({
  projectId,
  chapter,
  index,
  saved,
  entities,
  variables,
  voices,
  onChange,
  onBack,
}: {
  projectId: string;
  chapter: Chapter;
  /** 章序(从 0 起) */
  index: number;
  /** 章节面板没有未保存的改动(配音与 AI 起草都按已保存的内容) */
  saved: boolean;
  entities: CodexEntityInfo[];
  variables: VariableDecl[];
  voices: RecapVoices;
  /** 改了结算;undefined = 删掉本章结算 */
  onChange: (recap: ChapterRecap | undefined) => void;
  onBack: () => void;
}) {
  const player = useRef<HTMLAudioElement | null>(null);
  const [playError, setPlayError] = useState<string | null>(null);
  const ai = useAiDraft(() => api.creatorDraftRecap(projectId, { chapter: chapter.id }));
  const characters = entities.filter((e) => e.type === "character");
  const bySlug = new Map(entities.map((e) => [e.slug, e]));
  const nameOf = (slug: string) => bySlug.get(slug)?.name ?? slug;
  const voiceOf = (speaker: string) => {
    const v = bySlug.get(speaker)?.voice;
    return v && parseVoiceRef(v) ? v : null;
  };

  const recap = chapter.recap;
  const quotes = recap?.quotes ?? [];
  const setRecap = (patch: Partial<ChapterRecap>) => onChange({ event: recap?.event ?? "", quotes, ...patch });
  const updateQuote = (i: number, patch: Partial<RecapQuote>) =>
    setRecap({
      quotes: quotes.map((q, j) => {
        if (j !== i) return q;
        const next = { ...q, ...patch };
        if ("condition" in patch && !patch.condition) delete next.condition;
        return next;
      }),
    });
  const removeQuote = (i: number) => {
    setRecap({ quotes: quotes.filter((_, j) => j !== i) });
    voices.clearChapter(chapter.id);
  };
  const rows = quotes.map((q, i) => ({ i, q, status: quoteVoiceStatus(q), job: voices.job(chapter.id, i), voice: voiceOf(q.speaker) }));
  const todo = rows.filter((r) => r.status !== "done" && r.voice && r.q.text.trim() && r.job?.state !== "running");
  const noFallback = recap ? speakersWithoutFallback(recap) : [];
  const unsavedTitle = saved ? undefined : "配音按已保存的台词生成,先保存章节";

  const play = async (assetId: string) => {
    setPlayError(null);
    try {
      const st = await api.creatorGetAsset(projectId, assetId);
      if (!st.url) throw new Error("配音文件不可用");
      player.current ??= new Audio();
      player.current.src = st.url;
      await player.current.play();
    } catch (err) {
      setPlayError(err instanceof Error ? err.message : "播放失败");
    }
  };

  return (
    <div className="recap-editor">
      <div className="recap-editor-head">
        <button type="button" className="graph-btn ghost" onClick={onBack}>
          ← 章节列表
        </button>
        <strong>
          {chapterOrdinal(index + 1)}　{chapter.title} · 结算
        </strong>
      </div>
      <p className="graph-panel-hint">
        玩家走完这一章时出现结算页:完成事件,再由几位人物各说一句「他人眼中的你」。每位人物最多显示一条:带条件且成立的优先,其次是不带条件的那条;最多显示{" "}
        {RECAP_SHOWN_QUOTES} 位。
      </p>

      <AiDraftButton
        state={ai}
        disabled={!saved}
        title={saved ? "AI 按本章各幕、变量与出场人物起草完成事件与评语,先预览再采用" : "AI 按已保存的章节起草,先保存章节"}
      />
      <AiDraftPreview
        state={ai}
        heading="AI 草稿(采用后替换本章结算,记得保存章节)"
        onAdopt={(d) => {
          voices.clearChapter(chapter.id);
          onChange({ event: d.event, quotes: d.quotes.map((q) => ({ speaker: q.speaker, text: q.text, ...(q.condition ? { condition: q.condition } : {}) })) });
        }}
      >
        {(d) => (
          <>
            <div className="ai-draft-field">
              <span className="ai-draft-label">完成事件</span>
              <span className="ai-draft-value">{d.event}</span>
            </div>
            {d.quotes.map((q, i) => (
              <div key={i} className="ai-draft-field">
                <span className="ai-draft-label">
                  {nameOf(q.speaker)}
                  {q.condition ? ` · 当 ${conditionText(q.condition)}` : " · 兜底"}
                </span>
                <span className="ai-draft-value">{q.text}</span>
              </div>
            ))}
            <span className="graph-panel-hint dim">
              参考了本章 {d.scenes} 幕{d.dropped ? `;另有 ${d.dropped} 条说话人或条件不合格,已丢掉` : ""}
            </span>
          </>
        )}
      </AiDraftPreview>

      {!recap ? (
        <div className="recap-empty">
          <p className="graph-panel-hint">这一章还没写结算,玩家走完这一章时不出结算页。</p>
          <button type="button" className="graph-btn" disabled={characters.length === 0} onClick={() => onChange({ event: "", quotes: [{ speaker: characters[0]!.slug, text: "" }] })}>
            ＋ 手写结算
          </button>
          {characters.length === 0 && <p className="graph-panel-hint">设定集里还没有人物,先在「人物与场景」里建人物。</p>}
        </div>
      ) : (
        <>
          <label className="graph-panel-field">
            完成事件
            <input
              value={recap.event}
              maxLength={MAX_EVENT}
              placeholder="一句话:这一章玩家做成了什么,如:在灯市认出了写信的人"
              onChange={(e) => setRecap({ event: e.target.value })}
            />
          </label>

          <div className="graph-panel-field">
            他人眼中的你
            <ol className="shot-voice-list">
              {rows.map((r) => (
                <li key={r.i} className={`shot-voice-row shot-echo-row ${r.status}`}>
                  <div className="shot-echo-head">
                    <Select<string>
                      size="sm"
                      value={r.q.speaker}
                      ariaLabel={`第 ${r.i + 1} 条评语的说话人`}
                      options={[
                        ...characters.map((e) => ({ value: e.slug, label: e.name })),
                        ...(bySlug.get(r.q.speaker)?.type === "character" ? [] : [{ value: r.q.speaker, label: `${r.q.speaker}(不是人物)` }]),
                      ]}
                      onChange={(speaker) => updateQuote(r.i, { speaker })}
                    />
                    <span className="graph-panel-hint dim">
                      {r.q.text.length}/{MAX_QUOTE}
                    </span>
                    <button type="button" className="graph-btn ghost" aria-label={`删除第 ${r.i + 1} 条评语`} onClick={() => removeQuote(r.i)}>
                      ✕
                    </button>
                  </div>
                  <textarea
                    className="graph-panel-textarea"
                    rows={2}
                    maxLength={MAX_QUOTE}
                    placeholder="这个人物此刻对玩家的看法,如:你比我想的更沉得住气。"
                    aria-label={`第 ${r.i + 1} 条评语的台词`}
                    value={r.q.text}
                    onChange={(e) => updateQuote(r.i, { text: e.target.value })}
                  />
                  <div className="recap-condition">
                    <span className="recap-condition-label">{r.q.condition ? "当" : "条件"}</span>
                    {r.q.condition && !isLeafCondition(r.q.condition) ? (
                      <span className="recap-condition-text">
                        {conditionText(r.q.condition)}
                        <button type="button" className="graph-btn ghost" title="去掉条件(这条变成兜底评语),可以再选变量重设" onClick={() => updateQuote(r.i, { condition: undefined })}>
                          ✕
                        </button>
                      </span>
                    ) : (
                      <ConditionEditor
                        value={r.q.condition}
                        variables={variables}
                        removeTitle="去掉条件(这条变成兜底评语)"
                        addPlaceholder="不带条件(兜底);选变量加条件…"
                        onChange={(condition: Condition | undefined) => updateQuote(r.i, { condition })}
                      />
                    )}
                  </div>
                  <div className="shot-voice-ops">
                    <span className="shot-voice-status">
                      {r.job?.state === "running"
                        ? "配音中…"
                        : r.job?.state === "failed"
                          ? `失败:${r.job.error ?? ""}`
                          : r.status === "done"
                            ? "已配音"
                            : r.status === "stale"
                              ? "台词改过,需要重新配音"
                              : r.voice
                                ? "未配音(只显示文字)"
                                : "缺音色(在人物卡上设置)"}
                    </span>
                    {r.q.voice && r.status === "done" && (
                      <button type="button" className="graph-btn ghost" onClick={() => void play(r.q.voice!.asset.assetId)}>
                        播放
                      </button>
                    )}
                    <button
                      type="button"
                      className="graph-btn ghost"
                      disabled={!saved || voices.submitting || !r.voice || !r.q.text.trim() || r.job?.state === "running"}
                      title={unsavedTitle}
                      onClick={() => void voices.generate(chapter.id, [r.i])}
                    >
                      {r.status === "none" ? "配音" : "重做"}
                    </button>
                  </div>
                </li>
              ))}
            </ol>
          </div>
          {quotes.length === 0 && <p className="form-error">至少要有一条评语;不想要结算就点下面的「删掉本章结算」。</p>}
          {noFallback.length > 0 && (
            <p className="recap-warn" role="status">
              {noFallback.map(nameOf).join("、")} 只有带条件的评语:条件都不成立时这位人物不出场。可以补一条不带条件的兜底。
            </p>
          )}

          <div className="graph-panel-actions">
            <button
              type="button"
              className="graph-btn"
              disabled={quotes.length >= MAX_RECAP_QUOTES || characters.length === 0}
              onClick={() => setRecap({ quotes: [...quotes, { speaker: characters[0]!.slug, text: "" }] })}
            >
              ➕ 加一条评语
            </button>
            <button
              type="button"
              className="graph-btn primary"
              disabled={!saved || voices.submitting || todo.length === 0}
              title={unsavedTitle}
              onClick={() => void voices.generate(chapter.id, todo.map((r) => r.i))}
            >
              {voices.submitting ? "受理中…" : todo.length ? `为 ${todo.length} 条配音` : "没有待配音的评语"}
            </button>
            <button
              type="button"
              className="graph-btn danger"
              onClick={() => {
                voices.clearChapter(chapter.id);
                onChange(undefined);
              }}
            >
              删掉本章结算
            </button>
          </div>
          {!saved && <p className="graph-panel-hint">章节有未保存的改动。配音按已保存的台词生成,先保存章节。</p>}
        </>
      )}
      {(voices.error || playError) && <p className="form-error">{voices.error ?? playError}</p>}
      <p className="graph-panel-hint dim">改动先落在章节面板,点「保存章节」才写入;配音完成后写进草稿,保存章节后在播放器里生效。</p>
    </div>
  );
}

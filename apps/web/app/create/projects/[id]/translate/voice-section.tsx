"use client";
/**
 * 翻译页的「配音」一节(ADR-074 第 4 期):这种语言的音色表(有台词的人物与旁白各选一个音色),
 * 一键给已译的台词生成配音。配音按句生成、按句计费,规则同原文配音:译文改了就不播,要重新生成。
 */
import { useState } from "react";
import type { LocalizationView } from "@actiwave/api";
import { MINIMAX_VOICES, parseVoiceRef } from "@actiwave/dsl";
import { VoicePicker } from "@/components/voice-picker";
import { langName, voiceState, voiceTodo } from "@/lib/localization";

/** 原文音色的显示名 */
function voiceLabel(ref: string | null): string {
  const id = parseVoiceRef(ref)?.voiceId;
  if (!id) return "没设";
  const v = MINIMAX_VOICES.find((x) => x.id === id);
  return v ? `${v.group} · ${v.label}` : id;
}

export function VoiceSection({
  projectId,
  view,
  busy,
  generating,
  onPickVoice,
  onGenerate,
}: {
  projectId: string;
  view: LocalizationView;
  busy: boolean;
  /** 正在提交生成请求 */
  generating: boolean;
  onPickVoice: (who: string, voice: string | null) => void;
  onGenerate: (keys: string[]) => Promise<void>;
}) {
  const [asking, setAsking] = useState(false);
  if (!view.speakers.length) return null;
  const lang = langName(view.lang);
  const lines = view.units.filter((u) => u.speaker);
  const done = lines.filter((u) => voiceState(u) === "ready").length;
  const pending = lines.filter((u) => voiceState(u) === "pending").length;
  const todo = voiceTodo(view);
  const noVoice = view.speakers.filter((s) => !view.voices[s.who]);

  return (
    <section className="tr-group tr-voices" id="tr-voices" aria-label="配音">
      <header className="tr-group-head">
        <h2>{lang}配音</h2>
        <span className="tr-group-count">
          已配 {done} / {lines.length} 句{pending ? ` · 生成中 ${pending} 句` : ""}
        </span>
        {todo.length ? (
          asking ? (
            <span className="tr-voice-ask">
              按句计费，生成 {todo.length} 句{lang}配音？
              <button
                type="button"
                className="graph-btn primary"
                disabled={generating}
                onClick={() => void onGenerate(todo.map((u) => u.key)).then(() => setAsking(false))}
              >
                {generating ? "提交中…" : "生成"}
              </button>
              <button type="button" className="graph-btn" disabled={generating} onClick={() => setAsking(false)}>
                取消
              </button>
            </span>
          ) : (
            <button type="button" className="btn btn-primary btn-sm" disabled={busy || generating} onClick={() => setAsking(true)}>
              为 {todo.length} 句生成{lang}配音
            </button>
          )
        ) : null}
      </header>
      <p className="graph-panel-hint">
        给每个说话人选一个{lang}音色（原文的音色念{lang}口音重）。配音按句生成、按句计费；译文改过的句子配音不播，要重新生成。
        玩家在设置里把「配音语言」选成「原声」时，听原文配音、看{lang}字幕。
      </p>
      <div className="tr-voice-table">
        {view.speakers.map((s) => (
          <div key={s.who} className={`tr-voice-row${view.voices[s.who] ? "" : " unset"}`}>
            <div className="tr-voice-who">
              <strong>{s.name}</strong>
              <span className="dim">
                {s.lines} 句 · 原文音色：{voiceLabel(s.sourceVoice)}
              </span>
            </div>
            <VoicePicker projectId={projectId} lang={view.lang} value={view.voices[s.who] ?? null} disabled={busy} onChange={(v) => onPickVoice(s.who, v)} />
          </div>
        ))}
      </div>
      {noVoice.length ? (
        <p className="graph-panel-hint">
          {noVoice.map((s) => `「${s.name}」`).join("")}还没选{lang}音色，对应的台词先不配。
        </p>
      ) : null}
    </section>
  );
}

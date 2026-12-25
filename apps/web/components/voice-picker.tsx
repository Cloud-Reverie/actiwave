"use client";

/**
 * 音色选择 + 试听(ADR-058)。值是带供应商前缀的音色 id(minimax:<voice_id>);
 * 旧数据里的描述文字不认,当作未设置。试听会真实合成一句(按一次配音计费),所以要点了才发。
 * 每种语言有自己的音色表(ADR-074 第 4 期):lang 缺省是作品的原文语言;试听按音色的语言念。
 */
import { useEffect, useRef, useState } from "react";
import { DEFAULT_SOURCE_LANG, MINIMAX_VOICES, parseVoiceRef, voicesForLang, type VoiceOption } from "@actiwave/dsl";
import { api } from "@actiwave/api/client";
import { useCreatorProject } from "@actiwave/api/react";
import { Select } from "@/components/select";

const optionOf = (v: VoiceOption) => ({ value: `minimax:${v.id}`, label: `${v.group} · ${v.label}${v.name ? `(${v.name})` : ""}` });

/** 一个音色写成一行字;没设置、不认的旧描述为空 */
export function voiceLabel(value: string | null | undefined): string {
  const voice = parseVoiceRef(value) ? MINIMAX_VOICES.find((v) => `minimax:${v.id}` === value) : undefined;
  return voice ? optionOf(voice).label : value ? "其他音色" : "";
}

/** 这种语言的音色选项;当前值是别的语言的音色时也列上,免得显示成「未设置」 */
function voiceOptions(lang: string, current: string) {
  const own = voicesForLang(lang);
  const extra = current && !own.some((v) => `minimax:${v.id}` === current) ? MINIMAX_VOICES.filter((v) => `minimax:${v.id}` === current) : [];
  const custom = current && !extra.length && !own.some((v) => `minimax:${v.id}` === current) ? [{ value: current, label: `其他音色 · ${parseVoiceRef(current)?.voiceId ?? current}` }] : [];
  return [{ value: "", label: "未设置" }, ...own.map(optionOf), ...extra.map(optionOf), ...custom];
}

/** 轮询一个音频任务直到就绪,返回播放地址;失败或超时抛错 */
export async function waitAudioUrl(projectId: string, assetId: string, timeoutMs = 60_000): Promise<string> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    await new Promise((r) => setTimeout(r, 1500));
    const st = await api.creatorGetAsset(projectId, assetId);
    if (st.status === "ready" && st.url) return st.url;
    if (st.status === "failed") throw new Error(typeof st.meta?.error === "string" ? st.meta.error : "合成失败");
  }
  throw new Error("合成超时，可稍后在任务队列查看");
}

/**
 * 音色试听:合成一句再播放(按一次配音计费)。同一时间只放一段,点别的音色或离开页面就停;
 * 同一个音色在这个页面上已经合成过,再点直接放,不重复花点数。
 */
export function useVoicePreview(projectId: string) {
  const [loading, setLoading] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const audio = useRef<HTMLAudioElement | null>(null);
  const urls = useRef(new Map<string, string>());
  const turn = useRef(0);
  useEffect(() => () => {
    turn.current++;
    audio.current?.pause();
  }, []);

  const preview = async (voice: string) => {
    const mine = ++turn.current;
    setError(null);
    audio.current?.pause();
    setLoading(voice);
    try {
      let url = urls.current.get(voice);
      if (!url) {
        const { id } = await api.creatorPreviewVoice(projectId, voice);
        url = await waitAudioUrl(projectId, id);
        urls.current.set(voice, url);
      }
      if (mine !== turn.current) return;
      audio.current ??= new Audio();
      audio.current.src = url;
      await audio.current.play();
    } catch (err) {
      if (mine === turn.current) setError(err instanceof Error ? err.message : "试听失败");
    } finally {
      if (mine === turn.current) setLoading(null);
    }
  };
  return { loading, error, preview };
}

export function VoicePicker({
  projectId,
  value,
  onChange,
  disabled,
  lang,
}: {
  projectId: string;
  value: string | null | undefined;
  onChange: (voice: string | null) => void;
  disabled?: boolean;
  /** 给哪种语言选音色;缺省作品的原文语言 */
  lang?: string;
}) {
  const project = useCreatorProject(lang ? "" : projectId);
  const forLang = lang ?? project.data?.languages?.source ?? DEFAULT_SOURCE_LANG;
  const current = parseVoiceRef(value) ? value! : "";
  const { loading, error, preview } = useVoicePreview(projectId);
  const previewing = loading !== null;
  const legacy = !!value && !current;

  return (
    <div className="voice-picker">
      <div className="voice-picker-row">
        <Select value={current} onChange={(v) => onChange(v || null)} options={voiceOptions(forLang, current)} />
        <button
          type="button"
          className="graph-btn"
          disabled={disabled || !current || previewing}
          title="用这个音色念一句试听（按一次配音计费）"
          onClick={() => void preview(current)}
        >
          {previewing ? "合成中…" : "试听"}
        </button>
      </div>
      {legacy && <p className="graph-panel-hint">原来写的是音色描述「{value}」，配音需要选一个具体音色。</p>}
      {error && <p className="form-error">{error}</p>}
    </div>
  );
}

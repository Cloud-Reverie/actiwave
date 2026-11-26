"use client";

/**
 * 音色选择 + 试听(ADR-058)。值是带供应商前缀的音色 id(minimax:<voice_id>);
 * 旧数据里的描述文字不认,当作未设置。试听会真实合成一句(按一次配音计费),所以要点了才发。
 */
import { useRef, useState } from "react";
import { MINIMAX_VOICES, parseVoiceRef } from "@actiwave/dsl";
import { api } from "@actiwave/api/client";
import { Select } from "@/components/select";

const OPTIONS = [
  { value: "", label: "未设置" },
  ...MINIMAX_VOICES.map((v) => ({ value: `minimax:${v.id}`, label: `${v.group} · ${v.label}` })),
];

/** 轮询一个音频任务直到就绪,返回播放地址;失败或超时抛错 */
export async function waitAudioUrl(projectId: string, assetId: string, timeoutMs = 60_000): Promise<string> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    await new Promise((r) => setTimeout(r, 1500));
    const st = await api.creatorGetAsset(projectId, assetId);
    if (st.status === "ready" && st.url) return st.url;
    if (st.status === "failed") throw new Error(typeof st.meta?.error === "string" ? st.meta.error : "合成失败");
  }
  throw new Error("合成超时,可稍后在任务队列查看");
}

export function VoicePicker({
  projectId,
  value,
  onChange,
  disabled,
}: {
  projectId: string;
  value: string | null | undefined;
  onChange: (voice: string | null) => void;
  disabled?: boolean;
}) {
  const current = parseVoiceRef(value) ? value! : "";
  const [previewing, setPreviewing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const audio = useRef<HTMLAudioElement | null>(null);
  const legacy = !!value && !current;

  const preview = async () => {
    if (!current) return;
    setError(null);
    setPreviewing(true);
    try {
      const { id } = await api.creatorPreviewVoice(projectId, current);
      const url = await waitAudioUrl(projectId, id);
      audio.current ??= new Audio();
      audio.current.src = url;
      await audio.current.play();
    } catch (err) {
      setError(err instanceof Error ? err.message : "试听失败");
    } finally {
      setPreviewing(false);
    }
  };

  return (
    <div className="voice-picker">
      <div className="voice-picker-row">
        <Select value={current} onChange={(v) => onChange(v || null)} options={OPTIONS} />
        <button
          type="button"
          className="graph-btn"
          disabled={disabled || !current || previewing}
          title="用这个音色念一句试听(按一次配音计费)"
          onClick={() => void preview()}
        >
          {previewing ? "合成中…" : "试听"}
        </button>
      </div>
      {legacy && <p className="graph-panel-hint">原来写的是音色描述「{value}」,配音需要选一个具体音色。</p>}
      {error && <p className="form-error">{error}</p>}
    </div>
  );
}

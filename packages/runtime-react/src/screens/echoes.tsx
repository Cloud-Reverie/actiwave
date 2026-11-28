"use client";
import { useEffect, useRef, useState } from "react";
import type { EchoView } from "@actiwave/runtime-core";
import { fill, useStrings } from "../i18n";
import { useIsPreview } from "../layout";
import { useS } from "../styles-context";
import { PlayerPanel } from "./panel";

/** 语音条长度随时长变化（像聊天里的语音消息）；时长未知时用最短的 */
export const echoBarWidth = (ms: number) => Math.round(Math.min(220, Math.max(96, 80 + (ms / 1000) * 14)));
const seconds = (ms: number) => `${Math.max(1, Math.round(ms / 1000))}″`;

const PlayIcon = () => (
  <svg aria-hidden="true" width="12" height="12" viewBox="0 0 12 12">
    <path d="M2.5 1.5v9l8-4.5z" fill="currentColor" />
  </svg>
);
const PauseIcon = () => (
  <svg aria-hidden="true" width="12" height="12" viewBox="0 0 12 12">
    <path d="M2.5 1.5h2.5v9H2.5zM7 1.5h2.5v9H7z" fill="currentColor" />
  </svg>
);

/**
 * 「聆听回响」（ADR-063 C7）：结局分镜上作者写的一到三句人物自白。每行头像、名字、语音条与台词；
 * 没有配音（或台词改过、配音不播）的只显示文字。同一时间只播一句，播放时压低背景音乐（同对白配音）；
 * Esc、点框外、关闭按钮都能关，关掉即停播。
 */
export function EchoPanel({
  echoes,
  voiceVolume = 1,
  muted = false,
  onVoiceActive,
  onClose,
}: {
  echoes: EchoView[];
  voiceVolume?: number;
  muted?: boolean;
  onVoiceActive?: (active: boolean) => void;
  onClose: () => void;
}) {
  const s = useS();
  const t = useStrings();
  const preview = useIsPreview();
  const panel = useRef<HTMLElement | null>(null);
  const audio = useRef<HTMLAudioElement | null>(null);
  const [playing, setPlaying] = useState<number | null>(null);
  const [progress, setProgress] = useState(0);
  const voiceActive = useRef(onVoiceActive);
  voiceActive.current = onVoiceActive;

  useEffect(() => {
    if (preview) return;
    panel.current?.querySelector<HTMLElement>("[data-echo-voice], [data-echo-close]")?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.stopPropagation();
      onClose();
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [preview, onClose]);

  // 关掉面板：停播，背景音乐恢复
  useEffect(
    () => () => {
      audio.current?.pause();
      voiceActive.current?.(false);
    },
    [],
  );
  useEffect(() => {
    if (!audio.current) return;
    audio.current.volume = voiceVolume;
    audio.current.muted = muted;
  }, [voiceVolume, muted]);

  const stop = () => {
    audio.current?.pause();
    setPlaying(null);
    setProgress(0);
    voiceActive.current?.(false);
  };
  const toggle = (index: number) => {
    const el = audio.current;
    const voice = echoes[index]?.voice;
    if (!el || !voice) return;
    if (playing === index) {
      stop();
      return;
    }
    el.src = voice.url;
    el.volume = voiceVolume;
    el.muted = muted;
    setPlaying(index);
    setProgress(0);
    voiceActive.current?.(true);
    el.play().catch(stop);
  };

  return (
    <div
      style={s.peekOverlay}
      onClick={(e) => {
        e.stopPropagation();
        onClose();
      }}
    >
      <PlayerPanel
        ref={panel}
        role="dialog"
        aria-modal="true"
        aria-label={t.echoesHeading}
        style={s.echoPanel}
        glassStyle={s.settingsGlass}
        bodyStyle={s.echoBody}
        onClick={(e) => e.stopPropagation()}
      >
        {(ps) => (
          <>
            <button type="button" data-echo-close="" style={ps.peekClose} aria-label={t.close} title={t.close} onClick={onClose}>
              ✕
            </button>
            <h2 style={ps.echoHeading}>{t.echoesHeading}</h2>
            <ul style={ps.echoList}>
              {echoes.map((e, i) => {
                const on = playing === i;
                return (
                  <li key={`${e.speaker}-${i}`} style={ps.echoRow} data-echo={e.speaker}>
                    {e.portraitUrl ? (
                      <img src={e.portraitUrl} alt="" style={ps.echoAvatar} />
                    ) : (
                      <span aria-hidden="true" style={ps.echoInitial}>
                        {[...e.name][0]}
                      </span>
                    )}
                    <div style={ps.echoMain}>
                      <span style={ps.echoName}>{e.name}</span>
                      {e.voice ? (
                        <button
                          type="button"
                          data-echo-voice=""
                          aria-pressed={on}
                          aria-label={on ? t.echoPause : fill(t.echoPlay, { name: e.name })}
                          style={{ ...ps.echoVoice, ...(on ? ps.echoVoiceOn : null), width: echoBarWidth(e.voice.ms) }}
                          onClick={() => toggle(i)}
                        >
                          <span aria-hidden="true" style={{ ...ps.echoVoiceFill, width: `${on ? Math.round(progress * 100) : 0}%` }} />
                          <span style={ps.echoVoiceIcon}>{on ? <PauseIcon /> : <PlayIcon />}</span>
                          {e.voice.ms > 0 ? <span style={ps.echoVoiceTime}>{seconds(e.voice.ms)}</span> : null}
                        </button>
                      ) : null}
                      <p style={ps.echoText}>{e.text}</p>
                    </div>
                  </li>
                );
              })}
            </ul>
            <audio
              ref={audio}
              preload="none"
              onTimeUpdate={(ev) => {
                const el = ev.currentTarget;
                setProgress(el.duration ? el.currentTime / el.duration : 0);
              }}
              onEnded={stop}
            />
          </>
        )}
      </PlayerPanel>
    </div>
  );
}

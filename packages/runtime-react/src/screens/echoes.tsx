"use client";
import { useEffect, useRef, useState } from "react";
import type { EchoView, PlayVoice } from "@actiwave/runtime-core";
import type { Styles } from "../styles";
import { fill, useStrings } from "../i18n";
import { useIsPreview } from "../layout";
import { useS } from "../styles-context";
import { PlayerPanel } from "./panel";
import { CloseGlyph } from "./pack-art";
import { scriptLang } from "../styles/tracking";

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
 * 一组语音条共用一个播放器（回响、章节结算的评语）：同一时间只播一句，再点同一句即停；
 * 播放时经 onVoiceActive 通知播放器压低背景音乐，卸载即停播并恢复。返回的 audio 元素要挂进页面。
 */
export function useVoiceToggle(voices: Array<PlayVoice | undefined>, { voiceVolume = 1, muted = false, onVoiceActive }: { voiceVolume?: number; muted?: boolean; onVoiceActive?: (active: boolean) => void }) {
  const audio = useRef<HTMLAudioElement | null>(null);
  const [playing, setPlaying] = useState<number | null>(null);
  const [progress, setProgress] = useState(0);
  const voiceActive = useRef(onVoiceActive);
  voiceActive.current = onVoiceActive;

  // 卸载：停播，背景音乐恢复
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
    const voice = voices[index];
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
  const element = (
    <audio
      ref={audio}
      preload="none"
      onTimeUpdate={(ev) => {
        const el = ev.currentTarget;
        setProgress(el.duration ? el.currentTime / el.duration : 0);
      }}
      onEnded={stop}
    />
  );
  return { playing, progress, toggle, element };
}

/** 头像（没有头像时取名字的第一个字） */
export function EchoAvatar({ echo, styles: ps }: { echo: EchoView; styles: Styles }) {
  return echo.portraitUrl ? (
    <img src={echo.portraitUrl} alt="" style={ps.echoAvatar} />
  ) : (
    <span aria-hidden="true" style={ps.echoInitial}>
      {[...echo.name][0]}
    </span>
  );
}

/** 语音条：长度随时长，播放中显示进度与暂停图标 */
export function EchoVoiceButton({ echo, on, progress, onToggle, styles: ps }: { echo: EchoView; on: boolean; progress: number; onToggle: () => void; styles: Styles }) {
  const t = useStrings();
  if (!echo.voice) return null;
  return (
    <button
      type="button"
      data-echo-voice=""
      aria-pressed={on}
      aria-label={on ? t.echoPause : fill(t.echoPlay, { name: echo.name })}
      style={{ ...ps.echoVoice, ...(on ? ps.echoVoiceOn : null), width: echoBarWidth(echo.voice.ms) }}
      onClick={onToggle}
    >
      <span aria-hidden="true" style={{ ...ps.echoVoiceFill, width: `${on ? Math.round(progress * 100) : 0}%` }} />
      <span style={ps.echoVoiceIcon}>{on ? <PauseIcon /> : <PlayIcon />}</span>
      {echo.voice.ms > 0 ? <span style={ps.echoVoiceTime}>{seconds(echo.voice.ms)}</span> : null}
    </button>
  );
}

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
  heading,
  lead,
}: {
  echoes: EchoView[];
  voiceVolume?: number;
  muted?: boolean;
  onVoiceActive?: (active: boolean) => void;
  onClose: () => void;
  /** 标题（缺省「回响」）；回廊回看章节结算时是章名 */
  heading?: string;
  /** 标题下的一行（回看结算时是本章事件） */
  lead?: string;
}) {
  const s = useS();
  const t = useStrings();
  const preview = useIsPreview();
  const panel = useRef<HTMLElement | null>(null);
  const voice = useVoiceToggle(
    echoes.map((e) => e.voice),
    { voiceVolume, muted, onVoiceActive },
  );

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
        aria-label={heading ?? t.echoesHeading}
        style={s.echoPanel}
        glassStyle={s.settingsGlass}
        bodyStyle={s.echoBody}
        onClick={(e) => e.stopPropagation()}
      >
        {(ps) => (
          <>
            <button type="button" data-echo-close="" style={ps.peekClose} aria-label={t.close} title={t.close} onClick={onClose}>
              <CloseGlyph />
            </button>
            <h2 style={ps.echoHeading}>{heading ?? t.echoesHeading}</h2>
            {lead ? <p style={ps.echoLead}>{lead}</p> : null}
            <ul style={ps.echoList}>
              {echoes.map((e, i) => (
                <li key={`${e.speaker}-${i}`} style={ps.echoRow} data-echo={e.speaker}>
                  <EchoAvatar echo={e} styles={ps} />
                  <div style={ps.echoMain}>
                    <span style={ps.echoName} lang={scriptLang(e.name)}>{e.name}</span>
                    <EchoVoiceButton echo={e} on={voice.playing === i} progress={voice.progress} onToggle={() => voice.toggle(i)} styles={ps} />
                    <p style={ps.echoText}>{e.text}</p>
                  </div>
                </li>
              ))}
            </ul>
            {voice.element}
          </>
        )}
      </PlayerPanel>
    </div>
  );
}

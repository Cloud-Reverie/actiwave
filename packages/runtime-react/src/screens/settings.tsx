"use client";
import { useEffect, useRef } from "react";
import type { PlayerLocale } from "../i18n";
import { useStrings } from "../i18n";
import type { PlayerPrefs } from "../prefs";
import { useIsPreview } from "../layout";
import { useS } from "../styles-context";
import { PlayerButton } from "./button";
import { useScreenLayout, type LayoutRegistry } from "./registry";

/** 设置页的数据（所有版式共用） */
export interface SettingsProps {
  prefs: PlayerPrefs;
  /** 当前生效的界面语言（偏好没设时跟随宿主） */
  locale: PlayerLocale;
  onChange: (patch: Partial<PlayerPrefs>) => void;
  onClose: () => void;
}

/** 0～1 音量 ↔ 0～100 滑杆，步长 10 */
function VolumeRow({ label, value, onChange }: { label: string; value: number; onChange: (v: number) => void }) {
  const s = useS();
  const pct = Math.round(value * 100);
  return (
    <label style={s.settingsRow}>
      <span style={s.settingsLabel}>{label}</span>
      <input type="range" min={0} max={100} step={10} value={pct} onChange={(e) => onChange(Number(e.target.value) / 100)} style={s.settingsRange} aria-valuetext={`${pct}%`} />
      <span style={s.settingsValue}>{pct}%</span>
    </label>
  );
}

/**
 * classic：居中的面板（主题配色），音量、静音、语言与快捷键说明。新功能，所有作品都有（A8）。
 * 打开时自动聚焦第一个控件；Esc、点面板外、关闭按钮都能关。
 */
function ClassicSettings({ prefs, locale, onChange, onClose }: SettingsProps) {
  const s = useS();
  const t = useStrings();
  const panel = useRef<HTMLDivElement | null>(null);
  const preview = useIsPreview();
  useEffect(() => {
    if (!preview) panel.current?.querySelector<HTMLElement>("input,button")?.focus();
  }, [preview]);
  const langs: { id: PlayerLocale; label: string }[] = [
    { id: "zh", label: "中文" },
    { id: "en", label: "English" },
  ];
  return (
    <div style={s.settingsOverlay} onClick={onClose}>
      <div ref={panel} role="dialog" aria-modal="true" aria-label={t.settings} style={s.settingsPanel} onClick={(e) => e.stopPropagation()}>
        <h2 style={s.settingsTitle}>{t.settings}</h2>
        <VolumeRow label={t.bgmVolume} value={prefs.bgmVolume} onChange={(v) => onChange({ bgmVolume: v })} />
        <VolumeRow label={t.voiceVolume} value={prefs.voiceVolume} onChange={(v) => onChange({ voiceVolume: v })} />
        <div style={s.settingsRow}>
          <span style={s.settingsLabel}>{t.mute}</span>
          <button type="button" role="switch" aria-checked={prefs.muted} aria-label={t.mute} style={prefs.muted ? s.settingsToggleOn : s.settingsToggle} onClick={() => onChange({ muted: !prefs.muted })}>
            {prefs.muted ? t.on : t.off}
          </button>
        </div>
        <div style={s.settingsRow} role="radiogroup" aria-label={t.language}>
          <span style={s.settingsLabel}>{t.language}</span>
          {langs.map((l) => (
            <button key={l.id} type="button" role="radio" aria-checked={locale === l.id} style={locale === l.id ? s.settingsToggleOn : s.settingsToggle} onClick={() => onChange({ locale: l.id })}>
              {l.label}
            </button>
          ))}
        </div>
        <h3 style={s.settingsSub}>{t.shortcuts}</h3>
        <dl style={s.settingsKeys}>
          {[
            [t.keySpace, t.keyPause],
            [t.keyArrows, t.keySeek],
            [t.keyEsc, t.keyMenu],
          ].map(([k, v]) => (
            <div key={k} style={s.settingsKeyRow}>
              <dt style={s.settingsKey}>{k}</dt>
              <dd style={s.settingsKeyText}>{v}</dd>
            </div>
          ))}
        </dl>
        <div style={s.settingsActions}>
          <PlayerButton state="primary" roundedStyle={{ ...s.menuBtn, ...s.primaryBtn }} shapedStyle={s.sealBtn!} onClick={onClose}>
            {t.close}
          </PlayerButton>
        </div>
      </div>
    </div>
  );
}

export const SETTINGS_LAYOUTS: LayoutRegistry<SettingsProps> = { classic: ClassicSettings };

export function SettingsScreen(props: SettingsProps) {
  const Layout = useScreenLayout("settings", SETTINGS_LAYOUTS);
  return <Layout {...props} />;
}

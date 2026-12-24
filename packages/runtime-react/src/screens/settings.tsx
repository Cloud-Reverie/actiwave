"use client";
import { useEffect, useRef, type ReactNode } from "react";
import type { DubbingMode } from "@actiwave/runtime-core";
import type { PlayerLocale } from "../i18n";
import { useStrings } from "../i18n";
import type { PlayerPrefs } from "../prefs";
import { useIsPreview } from "../layout";
import type { Styles } from "../styles";
import { useS } from "../styles-context";
import { PlayerButton } from "./button";
import { useOptionKeys } from "./keys";
import { BitmapRange, ChipButton, useChipArt, useSliderArt } from "./pack-art";
import { PlayerPanel } from "./panel";
import { useScreenLayout, type LayoutRegistry } from "./registry";

/** 设置页的数据（所有版式共用） */
export interface SettingsProps {
  prefs: PlayerPrefs;
  /** 当前生效的界面语言（偏好没设时跟随宿主） */
  locale: PlayerLocale;
  /** 给不给「配音语言」一项（ADR-074 第 4 期）：作品多语言而且有配音时才给 */
  offerDubbing?: boolean;
  onChange: (patch: Partial<PlayerPrefs>) => void;
  onClose: () => void;
}

/** 0～1 音量 ↔ 0～100 滑杆，步长 10 */
function VolumeRow({ label, value, onChange }: { label: string; value: number; onChange: (v: number) => void }) {
  const s = useS();
  const pct = Math.round(value * 100);
  const art = useSliderArt();
  return (
    <label style={s.settingsRow}>
      <span style={s.settingsLabel}>{label}</span>
      {art ? (
        <BitmapRange art={art} value={pct} onChange={(v) => onChange(v / 100)} valueText={`${pct}%`} />
      ) : (
        <input type="range" min={0} max={100} step={10} value={pct} onChange={(e) => onChange(Number(e.target.value) / 100)} style={s.settingsRange} aria-valuetext={`${pct}%`} />
      )}
      <span style={s.settingsValue}>{pct}%</span>
    </label>
  );
}

/**
 * classic：居中的面板（主题配色），音量、静音、语言、配音语言与快捷键说明。新功能，所有作品都有（A8）。
 * 打开时自动聚焦第一个控件；Esc、点面板外、关闭按钮都能关。
 */
function ClassicSettings({ prefs, locale, offerDubbing, onChange, onClose }: SettingsProps) {
  const s = useS();
  const t = useStrings();
  const panel = useRef<HTMLElement | null>(null);
  const preview = useIsPreview();
  useEffect(() => {
    if (!preview) panel.current?.querySelector<HTMLElement>("input,button")?.focus();
  }, [preview]);
  const chip = useChipArt();
  /** 开关与语言选项：纹样包有小铭牌时画位图（ADR-072 补充），否则平台样式 */
  const toggle = (p: typeof s, on: boolean, props: { role: string; "aria-checked": boolean; "aria-label"?: string; onClick: () => void; children: string }, key?: string) =>
    chip ? (
      <ChipButton key={key} chip={chip} on={on} style={(on ? p.settingsChipOn : p.settingsChip)!} {...props} />
    ) : (
      <button key={key} type="button" style={on ? p.settingsToggleOn : p.settingsToggle} {...props} />
    );
  const langs: { id: PlayerLocale; label: string }[] = [
    { id: "zh", label: "中文" },
    { id: "en", label: "English" },
  ];
  const dubbings: { id: DubbingMode; label: string }[] = [
    { id: "follow", label: t.dubbingFollow },
    { id: "original", label: t.dubbingOriginal },
  ];
  return (
    <div style={s.settingsOverlay} onClick={onClose}>
      <PlayerPanel
        ref={panel}
        role="dialog"
        aria-modal="true"
        aria-label={t.settings}
        style={s.settingsPanel}
        glassStyle={s.settingsGlass}
        bodyStyle={s.settingsBody}
        onClick={(e) => e.stopPropagation()}
      >
        {(p) => (
          <>
            <h2 style={p.settingsTitle}>{t.settings}</h2>
            <VolumeRow label={t.bgmVolume} value={prefs.bgmVolume} onChange={(v) => onChange({ bgmVolume: v })} />
            <VolumeRow label={t.voiceVolume} value={prefs.voiceVolume} onChange={(v) => onChange({ voiceVolume: v })} />
            <div style={p.settingsRow}>
              <span style={p.settingsLabel}>{t.mute}</span>
              {toggle(p, prefs.muted, { role: "switch", "aria-checked": prefs.muted, "aria-label": t.mute, onClick: () => onChange({ muted: !prefs.muted }), children: prefs.muted ? t.on : t.off })}
            </div>
            <div style={p.settingsRow} role="radiogroup" aria-label={t.language}>
              <span style={p.settingsLabel}>{t.language}</span>
              {langs.map((l) => toggle(p, locale === l.id, { role: "radio", "aria-checked": locale === l.id, onClick: () => onChange({ locale: l.id }), children: l.label }, l.id))}
            </div>
            {offerDubbing ? (
              <div style={p.settingsRow} role="radiogroup" aria-label={t.dubbing}>
                <span style={p.settingsLabel}>{t.dubbing}</span>
                {dubbings.map((d) => {
                  const on = (prefs.dubbing ?? "follow") === d.id;
                  return toggle(p, on, { role: "radio", "aria-checked": on, onClick: () => onChange({ dubbing: d.id }), children: d.label }, d.id);
                })}
              </div>
            ) : null}
            <h3 style={p.settingsSub}>{t.shortcuts}</h3>
            <dl style={p.settingsKeys}>
              {[
                [t.keySpace, t.keyPause],
                [t.keyArrows, t.keySeek],
                [t.keyEsc, t.keyMenu],
              ].map(([k, v]) => (
                <div key={k} style={p.settingsKeyRow}>
                  <dt style={p.settingsKey}>{k}</dt>
                  <dd style={p.settingsKeyText}>{v}</dd>
                </div>
              ))}
            </dl>
            <div style={p.settingsActions}>
              <PlayerButton state="primary" roundedStyle={{ ...p.menuBtn, ...p.primaryBtn }} shapedStyle={p.sealBtn!} onClick={onClose}>
                {t.close}
              </PlayerButton>
            </div>
          </>
        )}
      </PlayerPanel>
    </div>
  );
}

/**
 * 问一句再做的面板：退出确认、选路页「去了就不能回头」共用。不分版式，底板随 player.panel。
 * 打开时聚焦第一个按钮；Esc、点面板外都等于取消。
 */
export function ConfirmDialog({ title, actions, onCancel, children }: {
  title: string;
  actions: { key: string; label: string; run: () => void; primary?: boolean }[];
  onCancel: () => void;
  children: (p: Styles) => ReactNode;
}) {
  const s = useS();
  const panel = useRef<HTMLElement | null>(null);
  const buttons = useRef<HTMLDivElement | null>(null);
  const preview = useIsPreview();
  useOptionKeys(buttons);
  useEffect(() => {
    if (!preview) panel.current?.querySelector<HTMLElement>("button")?.focus();
  }, [preview]);
  useEffect(() => {
    if (preview) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.stopPropagation();
      onCancel();
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [preview, onCancel]);
  return (
    <div style={s.settingsOverlay} onClick={onCancel}>
      <PlayerPanel
        ref={panel}
        role="alertdialog"
        aria-modal="true"
        aria-label={title}
        style={s.confirmPanel}
        glassStyle={s.settingsGlass}
        bodyStyle={s.confirmBody}
        onClick={(e) => e.stopPropagation()}
      >
        {(p) => (
          <>
            <h2 style={p.confirmTitle}>{title}</h2>
            {children(p)}
            <div ref={buttons} style={p.confirmActions}>
              {actions.map((a) => (
                <PlayerButton key={a.key} state={a.primary ? "primary" : "normal"} roundedStyle={{ ...p.menuBtn, ...(a.primary ? p.primaryBtn : null), ...p.confirmBtn }} shapedStyle={p.sealBtn!} data-confirm={a.key} onClick={a.run}>
                  {a.label}
                </PlayerButton>
              ))}
            </div>
          </>
        )}
      </PlayerPanel>
    </div>
  );
}

/** 退出确认（B1）：游戏中点关闭时先问一句；存档每拍自动写，所以只是提醒进度还在 */
export function ExitConfirm({ onConfirm, onCancel }: { onConfirm: () => void; onCancel: () => void }) {
  const t = useStrings();
  return (
    <ConfirmDialog
      title={t.exitConfirm}
      onCancel={onCancel}
      actions={[
        { key: "stay", label: t.keepPlaying, run: onCancel, primary: true },
        { key: "exit", label: t.exit, run: onConfirm },
      ]}
    >
      {(p) => <p style={p.confirmNote}>{t.exitConfirmNote}</p>}
    </ConfirmDialog>
  );
}

export const SETTINGS_LAYOUTS: LayoutRegistry<SettingsProps> = { classic: ClassicSettings };

export function SettingsScreen(props: SettingsProps) {
  const Layout = useScreenLayout("settings", SETTINGS_LAYOUTS);
  return <Layout {...props} />;
}

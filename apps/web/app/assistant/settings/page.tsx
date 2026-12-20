"use client";

/** 小秘书区 · 设置:改动生效方式(跟着账号)和图标位置(只记在本机) */
import type { AssistantMode } from "@actiwave/api";
import { useAssistantPatchPrefs, useAssistantStatus } from "@actiwave/api/react";
import { Tabs } from "@/components/tabs";
import { assistantDock, PLACEMENTS, useAssistantDock } from "@/lib/assistant-dock";
import { Head, LoadError } from "../shared";

const MODES: { id: AssistantMode; title: string; text: string }[] = [
  { id: "preview", title: "先预览，确认后应用", text: "推荐。改动先在卡片中展示，确认后再写入作品。" },
  { id: "direct", title: "文字修改直接应用", text: "仅修改文字的一批在本轮结束时自动写入作品，仍可整批撤销。增删分镜、修改剧情线、删除内容及出图、视频与配音仍需每次确认。" },
];

export default function AssistantSettings() {
  const status = useAssistantStatus();
  const patch = useAssistantPatchPrefs();
  const dock = useAssistantDock();
  const mode = status.data?.mode ?? "preview";
  const place = PLACEMENTS.find((p) => p.id === dock.placement) ?? PLACEMENTS[0]!;
  return (
    <div className="ah-page ah-narrow">
      <Head title="设置" sub="小秘书的工作方式。修改即时生效。" />

      <section className="ah-card">
        <h2>改动生效方式</h2>
        {MODES.map((m) => (
          <label key={m.id} className={`ah-radio${mode === m.id ? " on" : ""}`}>
            <input type="radio" name="asst-mode" checked={mode === m.id} disabled={patch.isPending} onChange={() => patch.mutate({ mode: m.id })} />
            <span>
              <strong>{m.title}</strong>
              <small>{m.text}</small>
            </span>
          </label>
        ))}
        <LoadError error={patch.error} />
      </section>

      <section className="ah-card">
        <h2>
          图标位置
          <span className="ah-sub">仅对当前设备生效</span>
        </h2>
        <Tabs
          label="图标位置"
          items={PLACEMENTS.map((p) => ({ value: p.id, label: p.title }))}
          value={dock.placement}
          onChange={(v) => assistantDock.place(v)}
        />
        <p className="ah-place-note">{place.text}</p>
        <p className="ah-note">在作品中按 ⌘J / Ctrl+J 可随时打开或收起小秘书；也可将顶栏入口向下拖出，转为浮动图标，拖回顶栏即恢复。</p>
      </section>
    </div>
  );
}

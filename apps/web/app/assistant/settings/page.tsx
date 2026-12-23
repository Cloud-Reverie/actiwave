"use client";

/** 小秘书区 · 设置:改动生效方式、每轮花费上限(跟着账号)和图标位置(只记在本机) */
import type { AssistantMode } from "@actiwave/api";
import { useAssistantPatchPrefs, useAssistantStatus } from "@actiwave/api/react";
import { useState } from "react";
import { Tabs } from "@/components/tabs";
import { assistantDock, PLACEMENTS, useAssistantDock } from "@/lib/assistant-dock";
import { Head, LoadError } from "../shared";

const MODES: { id: AssistantMode; title: string; text: string }[] = [
  { id: "preview", title: "先预览，确认后应用", text: "推荐。改动先在卡片中展示，确认后再写入作品。" },
  { id: "direct", title: "文字修改直接应用", text: "仅修改文字的一批在本轮结束时自动写入作品，仍可整批撤销。增删分镜、修改剧情线、删除内容及出图、视频与配音仍需每次确认。" },
];

/** 每轮花费上限的几个档(点);「跟随平台」= 不自设 */
const LIMIT_PRESETS = [10, 20, 50, 100] as const;
const MPT = 1000;

/** 每轮花费上限:设了就代替平台的默认上限,可高可低(Cynthia 2026-12-20) */
function TurnLimit() {
  const status = useAssistantStatus();
  const patch = useAssistantPatchPrefs();
  const current = status.data?.turnLimitMpt ?? null;
  const preset = current === null ? "platform" : LIMIT_PRESETS.find((p) => p * MPT === current) ? String(current / MPT) : "custom";
  const [choice, setChoice] = useState<string | null>(null);
  const shown = choice ?? preset;
  // 自定义的输入框:没动过时显示现在设的点数
  const [typed, setDraft] = useState<string | null>(null);
  const draft = typed ?? (current !== null ? String(current / MPT) : "");
  const value = draft.trim() === "" ? NaN : Number(draft);
  const valid = Number.isInteger(value) && value >= 1 && value <= 1000;
  const save = (mpt: number | null) =>
    patch.mutate({ turnLimitMpt: mpt }, {
      onSuccess: () => {
        setChoice(null);
        setDraft(null);
      },
    });
  const pick = (v: string) => {
    if (v === "custom") {
      setChoice("custom");
      setDraft(null);
      return;
    }
    setChoice(null);
    save(v === "platform" ? null : Number(v) * MPT);
  };
  return (
    <section className="ah-card">
      <h2>
        每轮花费上限
        <span className="ah-sub">仅对你本人生效</span>
      </h2>
      <Tabs
        label="每轮花费上限"
        items={[
          { value: "platform", label: "跟随平台" },
          ...LIMIT_PRESETS.map((p) => ({ value: String(p), label: `${p} 点` })),
          { value: "custom", label: current !== null && preset === "custom" ? `自定义 · ${current / MPT} 点` : "自定义" },
        ]}
        value={shown}
        onChange={pick}
      />
      {shown === "custom" && (
        <form
          className="ah-limit-form"
          onSubmit={(e) => {
            e.preventDefault();
            if (valid) save(value * MPT);
          }}
        >
          <label>
            每轮最多
            <input type="number" inputMode="numeric" min={1} max={1000} step={1} value={draft} onChange={(e) => setDraft(e.target.value)} aria-label="每轮最多花费的点数" />
            点
          </label>
          <button type="submit" className="btn btn-primary btn-sm" disabled={!valid || value * MPT === current || patch.isPending}>
            {patch.isPending ? "保存中…" : "保存"}
          </button>
          {draft.trim() !== "" && !valid && <span className="ah-field-error">请输入 1 到 1000 之间的整数。</span>}
        </form>
      )}
      <p className="ah-place-note">
        {current === null
          ? "按平台的默认上限暂停，并询问是否继续。"
          : `一轮对话累计扣到 ${current / MPT} 点即暂停，并询问是否继续；不再使用平台的默认上限。`}
      </p>
      <p className="ah-note">计入小秘书的对话和代为起草的文字，从秘书池扣除；出图、视频与配音每次单独确认，不计入此上限。上限设得越高，一轮能做的事越多，花费也可能越多。</p>
      <LoadError error={patch.error} />
    </section>
  );
}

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

      <TurnLimit />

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
        <p className="ah-note">在创作端和 Wiki 按 ⌘J / Ctrl+J 可随时打开或收起小秘书；也可将顶栏入口向下拖出，转为浮动图标，拖回顶栏即恢复。</p>
      </section>
    </div>
  );
}

"use client";

/**
 * 自带模型 · 「要用在哪里」的两行设置(ADR-092):创作时 / 小秘书默认使用我的 Codex,各带模型和思考强度。
 * 连接成功弹层和自带模型页共用。可选的模型和强度来自这台电脑的 Codex(连接时读取)。
 */
import type { CodexLinkDevice, CodexLinkPrefsPatch, CodexLinkStatus } from "@actiwave/api";
import { useCodexLinkSavePrefs } from "@actiwave/api/react";
import { Select } from "@/components/select";
import { effectiveChoice, effortLabel } from "@/lib/codex-link";

type Which = "create" | "assistant";

const COPY: Record<Which, { title: string; note: string }> = {
  create: {
    title: "创作时默认使用我的 Codex",
    note: "写提示词、设定集、翻译等文字，以及首帧、AI 图片节点等图片，默认交给你的 Codex 生成，不扣点数。作品中单独选过模型的地方，仍按那里的选择。",
  },
  assistant: {
    title: "小秘书默认使用我的 Codex",
    note: "小秘书的对话和她发起的文字、图片任务默认交给你的 Codex，不扣点数。回复会比平台模型慢一些，单次对话可在小秘书面板顶部切换。",
  },
};

function patchOf(which: Which, change: { on?: boolean; model?: string | null; effort?: string | null }): CodexLinkPrefsPatch {
  const out: CodexLinkPrefsPatch = {};
  if (which === "create") {
    if (change.on !== undefined) out.createOn = change.on;
    if (change.model !== undefined) out.createModel = change.model;
    if (change.effort !== undefined) out.createEffort = change.effort;
  } else {
    if (change.on !== undefined) out.assistantOn = change.on;
    if (change.model !== undefined) out.assistantModel = change.model;
    if (change.effort !== undefined) out.assistantEffort = change.effort;
  }
  return out;
}

export function UseSettings({ status, device }: { status: CodexLinkStatus; device: CodexLinkDevice }) {
  return (
    <div className="own-settings">
      <SettingRow which="create" status={status} device={device} />
      <SettingRow which="assistant" status={status} device={device} />
    </div>
  );
}

function SettingRow({ which, status, device }: { which: Which; status: CodexLinkStatus; device: CodexLinkDevice }) {
  const save = useCodexLinkSavePrefs();
  const prefs = status.prefs;
  const on = which === "create" ? prefs.createOn : prefs.assistantOn;
  const recommended = status.recommended[which];
  const pick = effectiveChoice(
    device.models,
    which === "create" ? prefs.createModel : prefs.assistantModel,
    which === "create" ? prefs.createEffort : prefs.assistantEffort,
    recommended,
  );
  const copy = COPY[which];
  const send = (change: Parameters<typeof patchOf>[1]) => save.mutate(patchOf(which, change));

  const modelOptions = device.models.map((m) => ({
    value: m.id,
    label: `${m.displayName}${m.id === recommended.model ? " · 推荐" : m.isDefault ? " · Codex 默认" : ""}`,
  }));
  const efforts = pick.model?.efforts ?? [];
  const effortOptions = efforts.map((e) => ({ value: e, label: effortLabel(e) }));
  const pickModel = (id: string) => {
    const next = device.models.find((m) => m.id === id);
    // 新模型不支持现在的强度时,换成它自己的默认强度
    const keep = pick.effort !== null && !!next?.efforts.includes(pick.effort);
    send(keep ? { model: id } : { model: id, effort: next?.defaultEffort ?? null });
  };

  return (
    <div className="own-setting">
      <div className="own-setting-text">
        <b>{copy.title}</b>
        <p>{copy.note}</p>
        <div className="own-setting-picks">
          <span className="own-setting-label">模型</span>
          <span className="own-setting-model">
            <Select
              value={pick.model?.id ?? ""}
              options={modelOptions}
              onChange={pickModel}
              placeholder="Codex 默认"
              disabled={modelOptions.length === 0}
              size="sm"
              ariaLabel={`${copy.title}：模型`}
            />
          </span>
          <span className="own-setting-label">思考强度</span>
          <span className="own-setting-effort">
            <Select
              value={pick.effort ?? ""}
              options={effortOptions}
              onChange={(e) => send({ effort: e })}
              placeholder="Codex 默认"
              disabled={effortOptions.length === 0}
              size="sm"
              ariaLabel={`${copy.title}：思考强度`}
            />
          </span>
        </div>
        {pick.missing && (
          <p className="own-setting-warn">
            你选的模型「{pick.missing}」已不在你的 Codex 里，现在使用{pick.model ? `「${pick.model.displayName}」` : " Codex 的默认模型"}。
          </p>
        )}
      </div>
      <button
        type="button"
        role="switch"
        aria-checked={on}
        aria-label={copy.title}
        className="ai-switch"
        onClick={() => send({ on: !on })}
      >
        <span />
      </button>
    </div>
  );
}

"use client";

/**
 * 技能详情 · 提示词编辑(ADR-032 结构化,ADR-083 搬进技能页):system 三段 + json 字段级产物 + 正反例 + 模板 / 格式 + 拼装预览。
 * 代码 registry 是默认值单源(模板能引用什么变量在代码);这里按字段覆盖,保存时等于代码默认的字段存 null。
 * 输入框一律自动撑高不内滚,滚动交给 sheet body。
 */
import { assembleSystemPrompt, type AiSkillPrompt, type AiSkillUpdateInput } from "@actiwave/api";
import { AutoTextarea } from "@/components/auto-textarea";
import { Select } from "@/components/select";
import { SideSheet } from "@/components/side-sheet";
import { useMemo, useState } from "react";

type PromptInput = NonNullable<AiSkillUpdateInput["prompt"]>;

export const PROMPT_RESET: PromptInput = {
  systemBackground: null,
  systemOutput: null,
  systemForbidden: null,
  jsonFieldDescs: null,
  examplePos: null,
  exampleNeg: null,
  userTemplate: null,
  format: null,
};

export const FORMAT_LABEL: Record<string, string> = { text: "自由文本", json: "JSON" };

/** 提示词已自定义的项数 */
export const promptOverrides = (p: AiSkillPrompt) => Object.values(p.overridden).filter(Boolean).length;

export function PromptEditor({
  title,
  prompt,
  busy,
  error,
  onClose,
  onSave,
}: {
  title: string;
  prompt: AiSkillPrompt;
  busy: boolean;
  error: string | null;
  onClose: () => void;
  onSave: (input: PromptInput) => void;
}) {
  const [systemBackground, setSystemBackground] = useState(prompt.systemBackground);
  const [systemOutput, setSystemOutput] = useState(prompt.systemOutput);
  const [fieldDescs, setFieldDescs] = useState<Record<string, string>>(() => Object.fromEntries(prompt.jsonFields.map((f) => [f.name, f.desc])));
  const [systemForbidden, setSystemForbidden] = useState(prompt.systemForbidden);
  const [examplePos, setExamplePos] = useState(prompt.examplePos);
  const [exampleNeg, setExampleNeg] = useState(prompt.exampleNeg);
  const [userTemplate, setUserTemplate] = useState(prompt.userTemplate);
  const [format, setFormat] = useState<"text" | "json">(prompt.format);

  /** json 且代码声明了字段 → 字段级产物编辑(字段名写死);否则产物描述为整段文本框 */
  const jsonMode = format === "json" && prompt.jsonFields.length > 0;

  const dirty =
    systemBackground !== prompt.systemBackground ||
    systemOutput !== prompt.systemOutput ||
    systemForbidden !== prompt.systemForbidden ||
    examplePos !== prompt.examplePos ||
    exampleNeg !== prompt.exampleNeg ||
    userTemplate !== prompt.userTemplate ||
    format !== prompt.format ||
    prompt.jsonFields.some((f) => (fieldDescs[f.name] ?? "") !== f.desc);

  // 最终 system 拼装预览(与运行时 buildMessages 同源 @actiwave/api)
  const preview = useMemo(
    () =>
      assembleSystemPrompt({
        background: systemBackground,
        output: systemOutput,
        jsonFields: format === "json" ? prompt.jsonFields.map((f) => ({ name: f.name, desc: fieldDescs[f.name] ?? f.desc })) : undefined,
        forbidden: systemForbidden,
        examplePos,
        exampleNeg,
        format,
      }),
    [prompt, systemBackground, systemOutput, fieldDescs, systemForbidden, examplePos, exampleNeg, format],
  );

  const payload = (): PromptInput => ({
    systemBackground,
    systemOutput,
    systemForbidden,
    // json 字段描述只在 json 格式下提交(text 格式清空,避免切格式后残留)
    jsonFieldDescs: format === "json" ? fieldDescs : {},
    examplePos,
    exampleNeg,
    userTemplate,
    format,
  });

  const mark = (on: boolean) => (on ? <span className="pill-overridden">已自定义</span> : null);

  return (
    <SideSheet open title={`提示词 · ${title}`} onClose={onClose} width={680}>
      {prompt.systemless ? (
        <div className="skill-systemless-note">
          <b>图片类技能</b>
          <p>模板即生图提示词：服务端按槽位逐张渲染（{`{{compositionHint}}`} 每个槽位不同）后交给图片模型。</p>
          <p>不发送消息组，系统提示三段、正反例与输出格式均不参与生图，因此不展示。</p>
        </div>
      ) : (
        <>
          <label className="sheet-label">
            背景设定（身份与当前任务）
            {mark(prompt.overridden.systemBackground)}
          </label>
          <AutoTextarea
            className="graph-panel-textarea"
            rows={2}
            maxLength={20000}
            value={systemBackground}
            placeholder="例如：你是互动影游的编剧助手，负责扩写人物卡的简介。"
            onChange={(e) => setSystemBackground(e.target.value)}
          />

          {jsonMode ? (
            <>
              <label className="sheet-label">
                产物描述（JSON 字段级；字段名由代码定义，与使用方的校验一致）
                {mark(prompt.overridden.jsonFieldDescs)}
              </label>
              {prompt.jsonFields.map((f) => (
                <div key={f.name} className="skill-field-desc">
                  <span className="skill-field-name mono">{f.name}</span>
                  <AutoTextarea
                    className="graph-panel-textarea"
                    rows={2}
                    maxLength={20000}
                    value={fieldDescs[f.name] ?? ""}
                    placeholder="该字段的产物要求（留空则使用代码默认）"
                    onChange={(e) => setFieldDescs((d) => ({ ...d, [f.name]: e.target.value }))}
                  />
                </div>
              ))}
            </>
          ) : (
            <>
              <label className="sheet-label">
                产物描述（期望模型输出的内容）
                {mark(prompt.overridden.systemOutput)}
              </label>
              <AutoTextarea
                className="graph-panel-textarea"
                rows={2}
                maxLength={20000}
                value={systemOutput}
                placeholder="例如：使用中文，80～150 字，聚焦人物本身的性格与外观要点。"
                onChange={(e) => setSystemOutput(e.target.value)}
              />
            </>
          )}

          <label className="sheet-label">
            禁止事项（拼装时置于系统提示末尾）
            {mark(prompt.overridden.systemForbidden)}
          </label>
          <AutoTextarea
            className="graph-panel-textarea"
            rows={2}
            maxLength={20000}
            value={systemForbidden}
            placeholder="例如：不写剧情，不使用 Markdown。"
            onChange={(e) => setSystemForbidden(e.target.value)}
          />

          <label className="sheet-label">
            正例（可选）
            {mark(prompt.overridden.examplePos)}
          </label>
          <AutoTextarea
            className="graph-panel-textarea"
            rows={2}
            maxLength={20000}
            value={examplePos}
            placeholder="期望输出的样例；填写后才会拼入系统提示。"
            onChange={(e) => setExamplePos(e.target.value)}
          />

          <label className="sheet-label">
            反例（可选）
            {mark(prompt.overridden.exampleNeg)}
          </label>
          <AutoTextarea
            className="graph-panel-textarea"
            rows={2}
            maxLength={20000}
            value={exampleNeg}
            placeholder="不应出现的输出样例；填写后才会拼入系统提示。"
            onChange={(e) => setExampleNeg(e.target.value)}
          />
        </>
      )}

      <label className="sheet-label">
        {prompt.systemless ? "模板（生图提示词；每个槽位渲染一张）" : "用户消息模板"}
        {mark(prompt.overridden.userTemplate)}
      </label>
      <AutoTextarea
        className="graph-panel-textarea"
        rows={3}
        maxLength={20000}
        value={userTemplate}
        onChange={(e) => setUserTemplate(e.target.value)}
      />
      <p className="graph-panel-hint dim">
        可用变量：{prompt.vars.map((v) => `{{${v}}}`).join(" ")}（执行时由代码填入，未知占位原样保留）
      </p>

      {!prompt.systemless && (
        <>
          <label className="sheet-label">
            输出格式
            {mark(prompt.overridden.format)}
          </label>
          <Select<"text" | "json">
            value={format}
            onChange={setFormat}
            options={[
              { value: "text", label: "自由文本" },
              { value: "json", label: "JSON（运行时拼装字段清单与输出约束）" },
            ]}
          />

          <details className="skill-preview-box">
            <summary>最终系统提示（实时拼装预览，与运行时一致）· {preview.length} 字符</summary>
            <pre className="skill-preview">{preview || "（空：此技能不发送系统提示）"}</pre>
          </details>
        </>
      )}

      {error && <p className="form-error">{error}</p>}
      <div className="graph-panel-actions">
        {promptOverrides(prompt) > 0 && (
          <button type="button" disabled={busy} onClick={() => onSave(PROMPT_RESET)}>
            {busy ? "处理中…" : "恢复默认提示词"}
          </button>
        )}
        <button type="button" className="graph-btn primary" disabled={busy || !dirty} onClick={() => onSave(payload())}>
          {busy ? "保存中…" : "保存"}
        </button>
      </div>
    </SideSheet>
  );
}

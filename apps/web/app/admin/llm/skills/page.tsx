"use client";

/**
 * 管理端 · Skill 管理:站内 AI 能力的统一配置(ADR-020,ADR-032 结构化)。
 * 代码 registry 是默认值单源(有哪些 skill / 模板能引用什么变量);这里按字段覆盖
 * system 三段 / json 字段描述 / 正反例 / user 模板 / 输出格式 / 参数,NULL=还原默认。
 * 参数优先级:skill 覆盖 > 路由 > 代码默认(路由管理配模型指向与渠道默认参数)。
 */
import { assembleSystemPrompt, type LlmSkillSetInput } from "@actiwave/api";
import { useAdminLlmSkills, useAdminLlmSetSkill, type LlmSkillInfo } from "@actiwave/api/react";
import { AutoTextarea } from "@/components/auto-textarea";
import { ListView } from "@/components/list-view";
import { SideSheet } from "@/components/side-sheet";
import { Select } from "@/components/select";
import { useEffect, useMemo, useState } from "react";

const FORMAT_LABEL: Record<string, string> = { text: "自由文本", json: "JSON" };

export default function AdminLlmSkillsPage() {
  const { data, isLoading } = useAdminLlmSkills();
  const setSkill = useAdminLlmSetSkill();
  const [editing, setEditing] = useState<LlmSkillInfo | null>(null);
  const [error, setError] = useState<string | null>(null);

  const save = async (skill: string, input: LlmSkillSetInput) => {
    setError(null);
    try {
      await setSkill.mutateAsync({ skill, input });
      setEditing(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "保存失败");
    }
  };

  return (
    <>
      <ListView
        title="Skill 管理"
        columns={[
          { key: "key", header: "Skill", render: (r) => <span className="mono">{r.key}</span> },
          { key: "summary", header: "说明", render: (r) => r.summary },
          { key: "format", header: "输出格式", render: (r) => FORMAT_LABEL[r.format] ?? r.format },
          {
            key: "overridden",
            header: "配置状态",
            render: (r) => {
              const n = Object.values(r.overridden).filter(Boolean).length;
              return n > 0 ? (
                <span className="pill-overridden">已自定义 {n} 项</span>
              ) : r.legacySystem ? (
                <span className="pill-overridden">整段覆盖(待迁移)</span>
              ) : (
                <span className="row-sub">代码默认</span>
              );
            },
          },
        ]}
        rows={data?.items}
        getRowKey={(r) => r.key}
        loading={isLoading}
        emptyText="暂无 skill(skill 清单由代码 registry 决定)"
        onRowClick={(r) => {
          setError(null);
          setEditing(r);
        }}
        banner={
          <p className="admin-page-hint">
            点行编辑提示词(system 三段/json 字段描述/正反例)、输出格式与参数(优先级:此处 &gt; 路由 &gt; 代码默认);
            变量与逻辑在代码库,模型指向在路由管理配置。
          </p>
        }
      />
      <SkillEditor
        skill={editing}
        busy={setSkill.isPending}
        error={error}
        onClose={() => setEditing(null)}
        onSave={save}
      />
    </>
  );
}

/** skill 编辑面板(ADR-032):system 三段 + json 字段级产物 + 正反例 + 模板/格式 + 参数覆盖 + 拼装预览。
 *  输入框一律自动撑高不内滚,滚动交给 sheet body;还原默认=全字段 NULL。 */
function SkillEditor({
  skill,
  busy,
  error,
  onClose,
  onSave,
}: {
  skill: LlmSkillInfo | null;
  busy: boolean;
  error: string | null;
  onClose: () => void;
  onSave: (skill: string, input: LlmSkillSetInput) => void;
}) {
  const [systemBackground, setSystemBackground] = useState("");
  const [systemOutput, setSystemOutput] = useState("");
  const [fieldDescs, setFieldDescs] = useState<Record<string, string>>({});
  const [systemForbidden, setSystemForbidden] = useState("");
  const [examplePos, setExamplePos] = useState("");
  const [exampleNeg, setExampleNeg] = useState("");
  const [userTemplate, setUserTemplate] = useState("");
  const [format, setFormat] = useState<"text" | "json">("text");
  const [maxTokensText, setMaxTokensText] = useState("");
  const [temperatureText, setTemperatureText] = useState("");

  useEffect(() => {
    if (skill) {
      setSystemBackground(skill.systemBackground);
      setSystemOutput(skill.systemOutput);
      setFieldDescs(Object.fromEntries(skill.jsonFields.map((f) => [f.name, f.desc])));
      setSystemForbidden(skill.systemForbidden);
      setExamplePos(skill.examplePos);
      setExampleNeg(skill.exampleNeg);
      setUserTemplate(skill.userTemplate);
      setFormat(skill.format);
      setMaxTokensText(String(skill.maxTokens));
      setTemperatureText(String(skill.temperature));
    }
  }, [skill]);

  // 参数输入:空串=还原默认(null);数值域校验(与契约一致)
  const parseNum = (text: string): number | null | "invalid" => {
    if (text.trim() === "") return null;
    const n = Number(text);
    return Number.isFinite(n) ? n : "invalid";
  };
  const maxTokens = parseNum(maxTokensText);
  const temperature = parseNum(temperatureText);
  /** 参数域校验(与契约一致);systemless(图片类)不消费 chat 参数,跳过——否则占位 0 会常驻报错并卡死保存 */
  const paramsInvalid =
    !!skill &&
    !skill.systemless &&
    (maxTokens === "invalid" ||
      temperature === "invalid" ||
      (maxTokens !== null && (!Number.isInteger(maxTokens) || maxTokens < 16 || maxTokens > 32000)) ||
      (temperature !== null && (temperature < 0 || temperature > 2)));

  /** json 且代码声明了字段 → 字段级产物编辑(字段名写死);否则产物描述为整段文本框 */
  const jsonMode = format === "json" && skill !== null && skill.jsonFields.length > 0;

  const dirty =
    skill !== null &&
    (systemBackground !== skill.systemBackground ||
      systemOutput !== skill.systemOutput ||
      systemForbidden !== skill.systemForbidden ||
      examplePos !== skill.examplePos ||
      exampleNeg !== skill.exampleNeg ||
      userTemplate !== skill.userTemplate ||
      format !== skill.format ||
      maxTokens !== skill.maxTokens ||
      temperature !== skill.temperature ||
      skill.jsonFields.some((f) => (fieldDescs[f.name] ?? "") !== f.desc));

  // 最终 system 拼装预览(与运行时 buildMessages 同源 @actiwave/api)
  const preview = useMemo(() => {
    if (!skill) return "";
    return assembleSystemPrompt({
      background: systemBackground,
      output: systemOutput,
      jsonFields:
        format === "json"
          ? skill.jsonFields.map((f) => ({ name: f.name, desc: fieldDescs[f.name] ?? f.desc }))
          : undefined,
      forbidden: systemForbidden,
      examplePos,
      exampleNeg,
      format,
    });
  }, [skill, systemBackground, systemOutput, fieldDescs, systemForbidden, examplePos, exampleNeg, format]);

  const payload = (): LlmSkillSetInput => ({
    systemBackground,
    systemOutput,
    systemForbidden,
    // json 字段描述只在 json 格式下提交(text 格式清空,避免切格式后残留)
    jsonFieldDescs: format === "json" ? fieldDescs : {},
    examplePos,
    exampleNeg,
    userTemplate,
    format,
    maxTokens: maxTokens === "invalid" ? null : maxTokens,
    temperature: temperature === "invalid" ? null : temperature,
  });

  return (
    <SideSheet open={skill !== null} title={skill ? `Skill:${skill.key}` : ""} onClose={onClose} width={680}>
      {skill && (
        <>
          <p className="graph-panel-hint dim">{skill.summary}</p>
          {skill.legacySystem && (
            <p className="form-error">
              此 skill 存在拆分前的整段 system 覆盖,现整段生效(展示在「背景设定」);保存一次即迁移为分段结构。
            </p>
          )}
          {skill.systemless ? (
            <div className="skill-systemless-note">
              <b>图片类 skill</b>
              <p>User 模板就是生图 prompt:server 按槽位逐张渲染({`{{compositionHint}}`} 每槽不同)后交给图模型。</p>
              <p>不发消息组——system 三段、正反例、输出格式与参数(maxTokens/temperature)均不参与生图,故不展示。</p>
            </div>
          ) : (
            <>
              <label className="sheet-label">
                背景设定(你是谁,现在做什么)
                {skill.overridden.systemBackground && <span className="pill-overridden">已自定义</span>}
              </label>
              <AutoTextarea
                className="graph-panel-textarea"
                rows={2}
                maxLength={20000}
                value={systemBackground}
                placeholder="如:你是互动影游的编剧助手,帮作者扩写人物卡的简介。"
                onChange={(e) => setSystemBackground(e.target.value)}
              />

              {jsonMode ? (
                <>
                  <label className="sheet-label">
                    产物描述(JSON 字段级;字段名由代码写死,与消费端校验一致)
                    {skill.overridden.jsonFieldDescs && <span className="pill-overridden">已自定义</span>}
                  </label>
                  {skill.jsonFields.map((f) => (
                    <div key={f.name} className="skill-field-desc">
                      <span className="skill-field-name mono">{f.name}</span>
                      <AutoTextarea
                        className="graph-panel-textarea"
                        rows={2}
                        maxLength={20000}
                        value={fieldDescs[f.name] ?? ""}
                        placeholder="该字段的产物要求(空=用代码默认)"
                        onChange={(e) => setFieldDescs((d) => ({ ...d, [f.name]: e.target.value }))}
                      />
                    </div>
                  ))}
                </>
              ) : (
                <>
                  <label className="sheet-label">
                    产物描述(期望 LLM 产出什么)
                    {skill.overridden.systemOutput && <span className="pill-overridden">已自定义</span>}
                  </label>
                  <AutoTextarea
                    className="graph-panel-textarea"
                    rows={2}
                    maxLength={20000}
                    value={systemOutput}
                    placeholder="如:保持中文,80~150 字,聚焦人物本身的性格与外观要点。"
                    onChange={(e) => setSystemOutput(e.target.value)}
                  />
                </>
              )}

              <label className="sheet-label">
                禁止事项(拼装时置于 system 尾部突出)
                {skill.overridden.systemForbidden && <span className="pill-overridden">已自定义</span>}
              </label>
              <AutoTextarea
                className="graph-panel-textarea"
                rows={2}
                maxLength={20000}
                value={systemForbidden}
                placeholder="如:不写剧情,不使用 markdown。"
                onChange={(e) => setSystemForbidden(e.target.value)}
              />

              <label className="sheet-label">
                正例(可选)
                {skill.overridden.examplePos && <span className="pill-overridden">已自定义</span>}
              </label>
              <AutoTextarea
                className="graph-panel-textarea"
                rows={2}
                maxLength={20000}
                value={examplePos}
                placeholder="期望输出的样例;填了才会拼进 system。"
                onChange={(e) => setExamplePos(e.target.value)}
              />

              <label className="sheet-label">
                反例(可选)
                {skill.overridden.exampleNeg && <span className="pill-overridden">已自定义</span>}
              </label>
              <AutoTextarea
                className="graph-panel-textarea"
                rows={2}
                maxLength={20000}
                value={exampleNeg}
                placeholder="不要这样输出的样例;填了才会拼进 system。"
                onChange={(e) => setExampleNeg(e.target.value)}
              />
            </>
          )}

          <label className="sheet-label">
            {skill.systemless ? "User 模板(生图 prompt;每槽位渲染一张,{{compositionHint}} 按槽位变化)" : "User 模板"}
            {skill.overridden.userTemplate && <span className="pill-overridden">已自定义</span>}
          </label>
          <AutoTextarea
            className="graph-panel-textarea"
            rows={3}
            maxLength={20000}
            value={userTemplate}
            onChange={(e) => setUserTemplate(e.target.value)}
          />
          <p className="graph-panel-hint dim">
            可用变量:{skill.vars.map((v) => `{{${v}}}`).join(" ")}(执行时代码填入,未知占位会原样保留)
          </p>

          {!skill.systemless && (
            <>
              <label className="sheet-label">
                输出格式
                {skill.overridden.format && <span className="pill-overridden">已自定义</span>}
              </label>
              <Select<"text" | "json">
                value={format}
                onChange={setFormat}
                options={[
                  { value: "text", label: "自由文本" },
                  { value: "json", label: "JSON(运行时拼装字段清单与输出约束)" },
                ]}
              />

              <label className="sheet-label">
                参数覆盖(留空=还原;优先级:此处 &gt; 路由 &gt; 代码默认)
                {(skill.overridden.maxTokens || skill.overridden.temperature) && <span className="pill-overridden">已自定义</span>}
              </label>
              <div className="skill-param-row">
                <label>
                  maxTokens(代码默认 {skill.maxTokens})
                  <input
                    type="number"
                    min={16}
                    max={32000}
                    step={1}
                    value={maxTokensText}
                    placeholder={String(skill.maxTokens)}
                    onChange={(e) => setMaxTokensText(e.target.value)}
                  />
                </label>
                <label>
                  temperature(代码默认 {skill.temperature})
                  <input
                    type="number"
                    min={0}
                    max={2}
                    step={0.1}
                    value={temperatureText}
                    placeholder={String(skill.temperature)}
                    onChange={(e) => setTemperatureText(e.target.value)}
                  />
                </label>
              </div>

              <details className="skill-preview-box">
                <summary>最终 System Prompt(实时拼装预览,与运行时一致)· {preview.length} 字符</summary>
                <pre className="skill-preview">{preview || "(空——此 skill 不发 system 消息)"}</pre>
              </details>
            </>
          )}

          {paramsInvalid && !skill.systemless && (
            <p className="form-error">参数无效:maxTokens 需 16~32000 的整数,temperature 需 0~2。</p>
          )}
          {error && <p className="form-error">{error}</p>}
          <div className="graph-panel-actions">
            {Object.values(skill.overridden).some(Boolean) || skill.legacySystem ? (
              <button
                type="button"
                disabled={busy}
                onClick={() =>
                  onSave(skill.key, {
                    systemBackground: null,
                    systemOutput: null,
                    systemForbidden: null,
                    jsonFieldDescs: null,
                    examplePos: null,
                    exampleNeg: null,
                    userTemplate: null,
                    format: null,
                    maxTokens: null,
                    temperature: null,
                  })
                }
              >
                {busy ? "处理中…" : "还原默认"}
              </button>
            ) : null}
            <button
              type="button"
              className="graph-btn primary"
              disabled={busy || !dirty || paramsInvalid}
              onClick={() => onSave(skill.key, payload())}
            >
              {busy ? "保存中…" : "保存"}
            </button>
          </div>
        </>
      )}
    </SideSheet>
  );
}

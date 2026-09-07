"use client";

/**
 * 管理端 · Skill 管理:站内 AI 能力的统一配置(ADR-020)。
 * 代码 registry 是默认值单源(有哪些 skill / 模板能引用什么变量);这里按字段覆盖
 * systemPrompt / userTemplate / 输出格式,NULL=还原默认。参数(maxTokens/temperature)在路由管理配。
 */
import { useAdminLlmSkills, useAdminLlmSetSkill, type LlmSkillInfo } from "@actiwave/api/react";
import { ListView } from "@/components/list-view";
import { SideSheet } from "@/components/side-sheet";
import { useEffect, useState } from "react";

const FORMAT_LABEL: Record<string, string> = { text: "自由文本", json: "JSON" };

export default function AdminLlmSkillsPage() {
  const { data, isLoading } = useAdminLlmSkills();
  const setSkill = useAdminLlmSetSkill();
  const [editing, setEditing] = useState<LlmSkillInfo | null>(null);
  const [error, setError] = useState<string | null>(null);

  const save = async (skill: string, input: { systemPrompt: string | null; userTemplate: string | null; format: "text" | "json" | null }) => {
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
              const n = [r.overridden.systemPrompt, r.overridden.userTemplate, r.overridden.format].filter(Boolean).length;
              return n > 0 ? (
                <span className="pill-overridden">已自定义 {n}/3 项</span>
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
            点行编辑提示词与输出格式(改的是文案,变量与逻辑在代码库);参数与模型指向在路由管理配置。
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

/** skill 编辑面板:system prompt / user 模板({{var}})/ 输出格式;还原默认=三字段全清覆盖。 */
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
  onSave: (skill: string, input: { systemPrompt: string | null; userTemplate: string | null; format: "text" | "json" | null }) => void;
}) {
  const [systemPrompt, setSystemPrompt] = useState("");
  const [userTemplate, setUserTemplate] = useState("");
  const [format, setFormat] = useState<"text" | "json">("text");

  useEffect(() => {
    if (skill) {
      setSystemPrompt(skill.systemPrompt);
      setUserTemplate(skill.userTemplate);
      setFormat(skill.format);
    }
  }, [skill]);

  const dirty =
    skill !== null &&
    (systemPrompt !== skill.systemPrompt || userTemplate !== skill.userTemplate || format !== skill.format);

  return (
    <SideSheet open={skill !== null} title={skill ? `Skill:${skill.key}` : ""} onClose={onClose}>
      {skill && (
        <>
          <p className="graph-panel-hint dim">{skill.summary}</p>

          <label className="sheet-label">
            System Prompt
            {skill.overridden.systemPrompt && <span className="pill-overridden">已自定义</span>}
          </label>
          <textarea className="graph-panel-textarea" rows={6} maxLength={20000} value={systemPrompt} onChange={(e) => setSystemPrompt(e.target.value)} />

          <label className="sheet-label">
            User 模板
            {skill.overridden.userTemplate && <span className="pill-overridden">已自定义</span>}
          </label>
          <textarea className="graph-panel-textarea" rows={4} maxLength={20000} value={userTemplate} onChange={(e) => setUserTemplate(e.target.value)} />
          <p className="graph-panel-hint dim">
            可用变量:{skill.vars.map((v) => `{{${v}}}`).join(" ")}(执行时代码填入,未知占位会原样保留)
          </p>

          <label className="sheet-label">
            输出格式
            {skill.overridden.format && <span className="pill-overridden">已自定义</span>}
          </label>
          <select value={format} onChange={(e) => setFormat(e.target.value as "text" | "json")}>
            <option value="text">自由文本</option>
            <option value="json">JSON(运行时追加「只输出合法 JSON」约束)</option>
          </select>

          <p className="graph-panel-hint dim">
            默认参数:maxTokens {skill.maxTokens} · temperature {skill.temperature}(实际生效值以路由管理为准)
          </p>

          {error && <p className="form-error">{error}</p>}
          <div className="graph-panel-actions">
            {skill.overridden.systemPrompt || skill.overridden.userTemplate || skill.overridden.format ? (
              <button
                type="button"
                disabled={busy}
                onClick={() => onSave(skill.key, { systemPrompt: null, userTemplate: null, format: null })}
              >
                {busy ? "处理中…" : "还原默认"}
              </button>
            ) : null}
            <button
              type="button"
              className="graph-btn primary"
              disabled={busy || !dirty}
              onClick={() => onSave(skill.key, { systemPrompt, userTemplate, format })}
            >
              {busy ? "保存中…" : "保存"}
            </button>
          </div>
        </>
      )}
    </SideSheet>
  );
}

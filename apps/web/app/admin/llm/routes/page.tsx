"use client";

/** 管理端 · LLM 路由管理:skill 清单(代码 registry,只读)+ skill→模型路由配置。 */
import { useAdminLlmModels, useAdminLlmRoutes, useAdminLlmSetRoute, useAdminLlmSkills } from "@actiwave/api/react";
import { useState } from "react";
import { MODALITY_LABEL } from "../labels";

export default function AdminLlmRoutesPage() {
  return (
    <main className="admin-content">
      <h1>路由管理</h1>
      <p className="admin-page-hint">
        Skill 清单与提示词在代码库维护(admin 只读);这里配置各 skill 用哪个模型与参数,换厂商/模型零代码。
      </p>            <RoutesSection />
    </main>
  );
}

function RoutesSection() {
  const { data, isLoading } = useAdminLlmRoutes();
  const skills = useAdminLlmSkills();
  const models = useAdminLlmModels();
  const setRoute = useAdminLlmSetRoute();
  const [error, setError] = useState<string | null>(null);
  const [form, setForm] = useState({ skill: "", modelId: "" });

  const submit = async () => {
    setError(null);
    try {
      await setRoute.mutateAsync({ skill: form.skill, modelId: form.modelId });
      setForm({ skill: "", modelId: "" });
    } catch (err) {
      setError(err instanceof Error ? err.message : "配置失败");
    }
  };

  return (
    <section className="admin-section">
      <h2>Skill 路由</h2>
      <p className="admin-page-hint">
        Skill 清单来自代码 registry(只读);这里配置各 skill 用哪个模型。换厂商/模型零代码。
      </p>
      {isLoading ? (
        <p>加载中…</p>
      ) : (
        <table className="admin-table">
          <thead>
            <tr>
              <th>Skill</th>
              <th>当前模型</th>
            </tr>
          </thead>
          <tbody>
            {(data?.items ?? []).map((r) => (
              <tr key={r.skill}>
                <td className="mono">{r.skill}</td>
                <td className="mono">{r.model}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      <div className="admin-form-row">
        <select value={form.skill} onChange={(e) => setForm({ ...form, skill: e.target.value })}>
          <option value="">选择 skill…</option>
          {(skills.data?.items ?? []).map((s) => (
            <option key={s.key} value={s.key}>
              {s.key}({s.summary})
            </option>
          ))}
        </select>
        <select value={form.modelId} onChange={(e) => setForm({ ...form, modelId: e.target.value })}>
          <option value="">路由到模型…</option>
          {(models.data?.items ?? []).map((m) => (
            <option key={m.id} value={m.id}>
              {m.model}({MODALITY_LABEL[m.modality] ?? m.modality})
            </option>
          ))}
        </select>
        <button type="button" className="graph-btn primary" disabled={!form.skill || !form.modelId} onClick={submit}>
          保存路由
        </button>
      </div>
      {error && <p className="form-error">{error}</p>}
    </section>
  );
}

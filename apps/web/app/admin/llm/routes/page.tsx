"use client";

/** 管理端 · LLM 路由管理:skill 清单(代码 registry,只读)+ skill→模型 路由配置。 */
import { useAdminLlmModels, useAdminLlmRoutes, useAdminLlmSetRoute, useAdminLlmSkills } from "@actiwave/api/react";
import { ListView } from "@/components/list-view";
import { useState } from "react";
import { MODALITY_LABEL } from "../labels";

export default function AdminLlmRoutesPage() {
  const { data, isLoading } = useAdminLlmRoutes();
  const models = useAdminLlmModels();
  const skills = useAdminLlmSkills();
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

  const modelOf = (modelId: string) => models.data?.items.find((m) => m.id === modelId);

  return (
    <ListView
      title="路由管理"
      columns={[
        { key: "skill", header: "Skill", render: (r) => <span className="mono">{r.skill}</span> },
        {
          key: "model",
          header: "路由到模型",
          render: (r) => {
            const m = modelOf(r.modelId);
            return (
              <>
                <span className="mono">{r.model}</span>
                {m && <span className="row-sub"> {MODALITY_LABEL[m.modality] ?? m.modality} · {m.providerName}</span>}
              </>
            );
          },
        },
      ]}
      rows={data?.items}
      getRowKey={(r) => r.skill}
      loading={isLoading}
      emptyText="还没有配置路由:skill 执行时会报「未配置模型路由」"
      belowTable={
        <section className="admin-subsection">
          <h2>新增 / 切换路由</h2>
          <p className="admin-page-hint">
            Skill 清单与提示词在代码库维护(admin 只读);这里只配「skill → 模型」,换厂商/模型零代码。
          </p>
          <div className="admin-inline-form">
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
            <button type="button" className="button-link" disabled={!form.skill || !form.modelId} onClick={submit}>
              保存路由
            </button>
          </div>
          {error && <p className="form-error">{error}</p>}
        </section>
      }
    />
  );
}

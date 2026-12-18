"use client";

/** 管理端 · 路由管理:skill 清单(代码 registry,只读)+ skill → 默认模型(模型标识,ADR-082)。第二期并进技能页的模型列表。 */
import { useAdminAiModels, useAdminLlmRoutes, useAdminLlmSetRoute, useAdminLlmSkills } from "@actiwave/api/react";
import { ListView } from "@/components/list-view";
import { Select } from "@/components/select";
import { useState } from "react";
import { MODALITY_LABEL } from "../labels";

export default function AdminLlmRoutesPage() {
  const { data, isLoading } = useAdminLlmRoutes();
  const models = useAdminAiModels();
  const skills = useAdminLlmSkills();
  const setRoute = useAdminLlmSetRoute();
  const [error, setError] = useState<string | null>(null);
  const [form, setForm] = useState({ skill: "", modelKey: "" });

  const submit = async () => {
    setError(null);
    try {
      await setRoute.mutateAsync({ skill: form.skill, modelKey: form.modelKey });
      setForm({ skill: "", modelKey: "" });
    } catch (err) {
      setError(err instanceof Error ? err.message : "配置失败");
    }
  };

  const modelOf = (key: string) => models.data?.items.find((m) => m.key === key);

  return (
    <ListView
      title="路由管理"
      columns={[
        { key: "skill", header: "Skill", render: (r) => <span className="mono">{r.skill}</span> },
        {
          key: "model",
          header: "默认模型",
          render: (r) => {
            const m = modelOf(r.modelKey);
            return (
              <>
                {r.model} <span className="row-sub mono">{r.modelKey}</span>
                {m && <span className="row-sub"> {MODALITY_LABEL[m.modality] ?? m.modality} · {m.channelName}</span>}
              </>
            );
          },
        },
      ]}
      rows={data?.items}
      getRowKey={(r) => r.skill}
      loading={isLoading}
      emptyText="还没有配置路由：skill 执行时会报「未配置模型路由」"
      belowTable={
        <section className="admin-subsection">
          <h2>新增 / 切换路由</h2>
          <p className="admin-page-hint">
            这里配「skill → 默认模型」，换模型零代码；提示词与输出格式在 Skill 管理页维护。已下线的模型不能做默认模型。
          </p>
          <div className="admin-inline-form">
            <Select
              value={form.skill}
              onChange={(skill) => setForm({ ...form, skill })}
              placeholder="选择 skill…"
              options={(skills.data?.items ?? []).map((s) => ({ value: s.key, label: `${s.key}(${s.summary})` }))}
            />
            <Select
              value={form.modelKey}
              onChange={(modelKey) => setForm({ ...form, modelKey })}
              placeholder="默认模型…"
              options={(models.data?.items ?? [])
                .filter((m) => m.scope !== "offline")
                .map((m) => ({ value: m.key, label: `${m.name}(${MODALITY_LABEL[m.modality] ?? m.modality} · ${m.channelName})` }))}
            />
            <button type="button" className="button-link" disabled={!form.skill || !form.modelKey} onClick={submit}>
              保存路由
            </button>
          </div>
          {error && <p className="form-error">{error}</p>}
        </section>
      }
    />
  );
}

"use client";

/** 管理端 · LLM 模型管理(ADR-019):主表=模型注册;渠道管理在下方插槽。
 *  密钥 AES-256-GCM 加密存储、只写不读;换厂商 = 加渠道 + 注册模型 + 路由页切换。 */
import {
  useAdminLlmCreateProvider,
  useAdminLlmDeleteProvider,
  useAdminLlmModels,
  useAdminLlmProviders,
  useAdminLlmRegisterModel,
  useAdminLlmToggleProvider,
} from "@actiwave/api/react";
import type { LlmModelCreateInput, LlmProviderInfo } from "@actiwave/api";
import { ListView } from "@/components/list-view";
import { useState } from "react";
import { MODALITY_LABEL } from "./labels";

export default function AdminLlmModelsPage() {
  const { data, isLoading } = useAdminLlmModels();
  return (
    <ListView
      title="模型管理"
      columns={[
        { key: "model", header: "模型", render: (m) => <span className="mono">{m.model}</span> },
        { key: "modality", header: "模态", render: (m) => MODALITY_LABEL[m.modality] ?? m.modality },
        { key: "providerName", header: "渠道", render: (m) => m.providerName },
        { key: "enabled", header: "状态", render: (m) => (m.enabled ? "启用" : "停用") },
      ]}
      rows={data?.items}
      getRowKey={(m) => m.id}
      loading={isLoading}
      emptyText="还没有注册模型:先在下方添加渠道,再注册模型"
      belowTable={
        <>
          <RegisterModelSection />
          <ProvidersSection />
        </>
      }
    />
  );
}

function RegisterModelSection() {
  const { data, isLoading } = useAdminLlmProviders();
  const register = useAdminLlmRegisterModel();
  const [error, setError] = useState<string | null>(null);
  const [form, setForm] = useState<{ providerId: string; model: string; modality: LlmModelCreateInput["modality"] }>({
    providerId: "",
    model: "",
    modality: "chat",
  });
  const [submitting, setSubmitting] = useState(false);

  const providers = data?.items ?? [];
  // 渠道列表后到时自动选中第一个(含已选渠道被删后的兜底)
  const providerId = providers.some((p) => p.id === form.providerId) ? form.providerId : (providers[0]?.id ?? "");
  const modality = form.modality;
  const setFormSafe = (patch: Partial<typeof form>) => setForm((f) => ({ ...f, ...patch }));

  const submit = async () => {
    setSubmitting(true);
    setError(null);
    try {
      await register.mutateAsync({ providerId, model: form.model, modality });
      setFormSafe({ model: "" });
    } catch (err) {
      setError(err instanceof Error ? err.message : "注册失败");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <section className="admin-subsection">
      <h2>注册模型</h2>
      <div className="admin-inline-form">
        <select value={providerId} onChange={(e) => setFormSafe({ providerId: e.target.value })} disabled={isLoading || providers.length === 0}>
          {providers.length === 0 && <option value="">暂无渠道</option>}
          {providers.map((p: LlmProviderInfo) => (
            <option key={p.id} value={p.id}>
              {p.name}
            </option>
          ))}
        </select>
        <input
          placeholder="模型名(如 MiniMax-M3)"
          value={form.model}
          onChange={(e) => setFormSafe({ model: e.target.value })}
        />
        <select value={modality} onChange={(e) => setFormSafe({ modality: e.target.value as LlmModelCreateInput["modality"] })}>
          {(Object.keys(MODALITY_LABEL) as Array<LlmModelCreateInput["modality"]>).map((value) => (
            <option key={value} value={value}>
              {MODALITY_LABEL[value]}
            </option>
          ))}
        </select>
        <button
          type="button"
          className="button-link"
          disabled={submitting || !providerId || !form.model}
          onClick={submit}
        >
          {submitting ? "注册中…" : "注册模型"}
        </button>
      </div>
      {error && <p className="form-error">{error}</p>}
    </section>
  );
}

function ProvidersSection() {
  const { data, isLoading } = useAdminLlmProviders();
  const create = useAdminLlmCreateProvider();
  const toggle = useAdminLlmToggleProvider();
  const remove = useAdminLlmDeleteProvider();
  const [error, setError] = useState<string | null>(null);
  const [form, setForm] = useState<{ name: string; type: "minimax" | "mock"; baseUrl: string; apiKey: string }>({
    name: "",
    type: "minimax",
    baseUrl: "https://api.minimax.chat/v1",
    apiKey: "",
  });
  const [creating, setCreating] = useState(false);

  const submit = async () => {
    setCreating(true);
    setError(null);
    try {
      await create.mutateAsync(form);
      setForm({ name: "", type: "minimax", baseUrl: "https://api.minimax.chat/v1", apiKey: "" });
    } catch (err) {
      setError(err instanceof Error ? err.message : "创建失败");
    } finally {
      setCreating(false);
    }
  };

  return (
    <section className="admin-subsection">
      <h2>渠道</h2>
      <table className="admin-table">
        <thead>
          <tr>
            <th>名称</th>
            <th>类型</th>
            <th>Base URL</th>
            <th>密钥</th>
            <th>状态</th>
            <th className="right">操作</th>
          </tr>
        </thead>
        <tbody>
          {(data?.items ?? []).map((p: LlmProviderInfo) => (
            <tr key={p.id}>
              <td>{p.name}</td>
              <td>{p.type}</td>
              <td className="mono">{p.baseUrl}</td>
              <td className="mono">{p.apiKeyMasked}</td>
              <td>
                <button type="button" className="row-action" onClick={() => toggle.mutate({ id: p.id, enabled: !p.enabled })}>
                  {p.enabled ? "停用" : "启用"}
                </button>
              </td>
              <td className="right">
                <button
                  type="button"
                  className="row-action danger"
                  onClick={() => {
                    if (window.confirm(`删除渠道「${p.name}」?其模型注册与路由将一并删除。`)) remove.mutate(p.id);
                  }}
                >
                  删除
                </button>
              </td>
            </tr>
          ))}
          {(data?.items ?? []).length === 0 && !isLoading && (
            <tr>
              <td colSpan={6}>暂无渠道</td>
            </tr>
          )}
        </tbody>
      </table>
      <div className="admin-inline-form">
        <input placeholder="渠道名称" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
        <select value={form.type} onChange={(e) => setForm({ ...form, type: e.target.value as "minimax" | "mock" })}>
          <option value="minimax">minimax</option>
          <option value="mock">mock(测试)</option>
        </select>
        <input placeholder="Base URL" value={form.baseUrl} onChange={(e) => setForm({ ...form, baseUrl: e.target.value })} />
        <input
          placeholder="API Key(只写,不回显)"
          type="password"
          value={form.apiKey}
          onChange={(e) => setForm({ ...form, apiKey: e.target.value })}
        />
        <button type="button" className="button-link" disabled={creating || !form.name || !form.apiKey} onClick={submit}>
          {creating ? "创建中…" : "新增渠道"}
        </button>
      </div>
      {error && <p className="form-error">{error}</p>}
    </section>
  );
}

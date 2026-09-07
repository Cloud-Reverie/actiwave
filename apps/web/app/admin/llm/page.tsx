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
import type { LlmProviderInfo } from "@actiwave/api";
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
      belowTable={<ProvidersSection />}
    />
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

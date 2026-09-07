"use client";

/** 管理端 · LLM 模型管理:渠道(key 只写不读)+ 模型注册。 */
import {
  useAdminLlmCreateProvider,
  useAdminLlmDeleteProvider,
  useAdminLlmModels,
  useAdminLlmProviders,
  useAdminLlmRegisterModel,
  useAdminLlmToggleProvider,
} from "@actiwave/api/react";
import type { LlmProviderInfo } from "@actiwave/api";
import { useState } from "react";
import { MODALITY_LABEL } from "./labels";

export default function AdminLlmModelsPage() {
  return (
    <main className="admin-content">
      <h1>模型管理</h1>
      <p className="admin-page-hint">
        渠道密钥 AES-256-GCM 加密存储、只写不读。换厂商 = 新增渠道 + 注册模型 + 到「路由管理」切换,零代码。
      </p>            <ProvidersSection />
      <ModelsSection />
    </main>
  );
}

function ProvidersSection() {
  const { data, isLoading } = useAdminLlmProviders();
  const create = useAdminLlmCreateProvider();
  const toggle = useAdminLlmToggleProvider();
  const remove = useAdminLlmDeleteProvider();
  const [error, setError] = useState<string | null>(null);
  const [form, setForm] = useState<{ name: string; type: "minimax" | "mock"; baseUrl: string; apiKey: string }>({ name: "", type: "minimax", baseUrl: "https://api.minimax.chat/v1", apiKey: "" });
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
    <section className="admin-section">
      <h2>渠道</h2>
      {isLoading ? (
        <p>加载中…</p>
      ) : (
        <table className="admin-table">
          <thead>
            <tr>
              <th>名称</th>
              <th>类型</th>
              <th>Base URL</th>
              <th>密钥</th>
              <th>状态</th>
              <th />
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
                  <button type="button" className="link-btn" onClick={() => toggle.mutate({ id: p.id, enabled: !p.enabled })}>
                    {p.enabled ? "已启用" : "已停用"}
                  </button>
                </td>
                <td>
                  <button
                    type="button"
                    className="link-btn danger"
                    onClick={() => {
                      if (window.confirm(`删除渠道「${p.name}」?其模型注册与路由将一并删除。`)) remove.mutate(p.id);
                    }}
                  >
                    删除
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      <div className="admin-form-row">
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
        <button type="button" className="graph-btn primary" disabled={creating || !form.name || !form.apiKey} onClick={submit}>
          {creating ? "创建中…" : "新增渠道"}
        </button>
      </div>
      {error && <p className="form-error">{error}</p>}
    </section>
  );
}

function ModelsSection() {
  const { data, isLoading } = useAdminLlmModels();
  const providers = useAdminLlmProviders();
  const register = useAdminLlmRegisterModel();
  const [error, setError] = useState<string | null>(null);
  const [form, setForm] = useState({ providerId: "", model: "", modality: "chat" });

  const submit = async () => {
    setError(null);
    try {
      await register.mutateAsync({
        providerId: form.providerId,
        model: form.model,
        modality: form.modality as "chat" | "image" | "audio" | "video" | "embedding",
      });
      setForm({ providerId: "", model: "", modality: "chat" });
    } catch (err) {
      setError(err instanceof Error ? err.message : "注册失败");
    }
  };

  return (
    <section className="admin-section">
      <h2>模型注册</h2>
      {isLoading ? (
        <p>加载中…</p>
      ) : (
        <table className="admin-table">
          <thead>
            <tr>
              <th>模型</th>
              <th>模态</th>
              <th>渠道</th>
              <th>状态</th>
            </tr>
          </thead>
          <tbody>
            {(data?.items ?? []).map((m) => (
              <tr key={m.id}>
                <td className="mono">{m.model}</td>
                <td>{MODALITY_LABEL[m.modality] ?? m.modality}</td>
                <td>{m.providerName}</td>
                <td>{m.enabled ? "启用" : "停用"}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      <div className="admin-form-row">
        <select value={form.providerId} onChange={(e) => setForm({ ...form, providerId: e.target.value })}>
          <option value="">选择渠道…</option>
          {(providers.data?.items ?? []).map((p) => (
            <option key={p.id} value={p.id}>
              {p.name}
            </option>
          ))}
        </select>
        <input placeholder="模型 id(如 MiniMax-M3 / image-01)" value={form.model} onChange={(e) => setForm({ ...form, model: e.target.value })} />
        <select value={form.modality} onChange={(e) => setForm({ ...form, modality: e.target.value })}>
          {Object.entries(MODALITY_LABEL).map(([k, v]) => (
            <option key={k} value={k}>
              {v}
            </option>
          ))}
        </select>
        <button type="button" className="graph-btn primary" disabled={!form.providerId || !form.model} onClick={submit}>
          注册模型
        </button>
      </div>
      {error && <p className="form-error">{error}</p>}
    </section>
  );
}

"use client";

/**
 * 管理端 · LLM 管理面(ADR-019):管"资源与路由",不管 prompt(skill registry 在代码)。
 * 四区:渠道(key 只写不读)/ 模型注册 / skill 路由 / 用量流水。
 */
import {
  useAdminLlmCreateProvider,
  useAdminLlmDeleteProvider,
  useAdminLlmModels,
  useAdminLlmProviders,
  useAdminLlmRegisterModel,
  useAdminLlmRoutes,
  useAdminLlmSetRoute,
  useAdminLlmSkills,
  useAdminLlmToggleProvider,
  useAdminLlmUsage,
} from "@actiwave/api/react";
import type { LlmProviderInfo } from "@actiwave/api";
import { useState } from "react";

const MODALITY_LABEL: Record<string, string> = {
  chat: "文本",
  image: "图片",
  audio: "声音",
  video: "视频",
  embedding: "向量",
};

export default function AdminLlmPage() {
  return (
    <main className="admin-content">
      <h1>LLM 管理</h1>
      <p className="admin-page-hint">
        渠道密钥加密存储、只写不读。Skill 清单与提示词在代码库维护(admin 只配「skill → 模型」路由)。
      </p>
      <ProvidersSection />
      <ModelsSection />
      <RoutesSection />
      <UsageSection />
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

function UsageSection() {
  const { data } = useAdminLlmUsage();
  const items = (data?.items ?? []).slice(0, 20);
  return (
    <section className="admin-section">
      <h2>用量流水(最近 20 条)</h2>
      {items.length === 0 ? (
        <p className="admin-page-hint">暂无调用。</p>
      ) : (
        <table className="admin-table">
          <thead>
            <tr>
              <th>时间</th>
              <th>Skill</th>
              <th>模型</th>
              <th>Prompt tokens</th>
              <th>Completion tokens</th>
              <th>估算成本(毫元)</th>
            </tr>
          </thead>
          <tbody>
            {items.map((u) => (
              <tr key={u.id}>
                <td>{new Date(u.createdAt).toLocaleString("zh-CN")}</td>
                <td className="mono">{u.skill}</td>
                <td className="mono">{u.model}</td>
                <td>{u.promptTokens}</td>
                <td>{u.completionTokens}</td>
                <td>{u.costMilli}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </section>
  );
}

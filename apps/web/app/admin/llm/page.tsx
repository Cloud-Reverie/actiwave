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
import type { LLM_PROVIDER_TYPES, LlmModelCreateInput, LlmProviderInfo, LlmModelInfo } from "@actiwave/api";
import { ListView } from "@/components/list-view";
import { Select } from "@/components/select";
import { api } from "@actiwave/api/client";
import { useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { MODALITY_LABEL } from "./labels";
import { VideoPricingEditor } from "./video-pricing";
import { CreatorPickEditor } from "./creator-pick";

type ProviderType = (typeof LLM_PROVIDER_TYPES)[number];
/** 选类型时预填的接口地址(anthropic 填根地址,SDK 自带 /v1) */
const DEFAULT_BASE_URL: Record<ProviderType, string> = {
  minimax: "https://api.minimax.chat/v1",
  anthropic: "https://api.anthropic.com",
  // 京东云模型网关(ADR-078):填根地址,适配器按模型名拼 /v3/... 路径
  aicloud: "https://aicloud-api.jdocloud.com",
  mock: "mock://local",
};

export default function AdminLlmModelsPage() {
  const { data, isLoading } = useAdminLlmModels();
  return (
    <ListView
      title="模型管理"
      columns={[
        { key: "model", header: "模型", render: (m) => <span className="mono">{m.model}</span> },
        { key: "modality", header: "模态", render: (m) => MODALITY_LABEL[m.modality] ?? m.modality },
        { key: "providerName", header: "渠道", render: (m) => m.providerName },
        { key: "pricing", header: "价格（毫元；token 价按千 tokens）", render: m => m.modality === "video"
          ? <><ModelPricing key={m.id} model={m} /><VideoPricingEditor key={`${m.id}:tiers`} model={m} /></>
          : m.modality === "chat"
            ? <><ModelPricing key={m.id} model={m} /><CreatorPickEditor key={`${m.id}:creator`} model={m} /></>
            : <ModelPricing key={m.id} model={m} /> },
        { key: "enabled", header: "状态", render: (m) => (m.enabled ? "启用" : "停用") },
      ]}
      rows={data?.items}
      getRowKey={(m) => m.id}
      loading={isLoading}
      emptyText="还没有注册模型：先在下方添加渠道，再注册模型"
      belowTable={
        <>
          {/* 先有渠道才能注册模型,按操作顺序排(UI 巡检 2026-12) */}
          <ProvidersSection />
          <RegisterModelSection />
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
        <Select
          value={providerId}
          onChange={(providerId) => setFormSafe({ providerId })}
          placeholder="暂无渠道"
          disabled={isLoading || providers.length === 0}
          options={providers.map((p: LlmProviderInfo) => ({ value: p.id, label: p.name }))}
        />
        <input
          placeholder="模型名（如 MiniMax-M3）"
          value={form.model}
          onChange={(e) => setFormSafe({ model: e.target.value })}
        />
        <Select<LlmModelCreateInput["modality"]>
          value={modality}
          onChange={(modality) => setFormSafe({ modality })}
          options={(Object.keys(MODALITY_LABEL) as Array<LlmModelCreateInput["modality"]>).map((value) => ({
            value,
            label: MODALITY_LABEL[value],
          }))}
        />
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
  const [form, setForm] = useState<{ name: string; type: ProviderType; baseUrl: string; apiKey: string }>({
    name: "",
    type: "minimax",
    baseUrl: DEFAULT_BASE_URL.minimax,
    apiKey: "",
  });
  const [creating, setCreating] = useState(false);

  const submit = async () => {
    setCreating(true);
    setError(null);
    try {
      await create.mutateAsync(form);
      setForm({ name: "", type: "minimax", baseUrl: DEFAULT_BASE_URL.minimax, apiKey: "" });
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
                    if (window.confirm(`删除渠道「${p.name}」？其模型注册与路由将一并删除。`)) remove.mutate(p.id);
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
        <Select<ProviderType>
          value={form.type}
          onChange={(type) => setForm({ ...form, type, baseUrl: DEFAULT_BASE_URL[type] })}
          options={[
            { value: "minimax", label: "minimax" },
            { value: "anthropic", label: "anthropic(Claude，支持图片）" },
            { value: "aicloud", label: "aicloud（京东云网关：文本、视频 Seedance 2.5 / MiniMax H3、出图 MiniMax-H3-Image）" },
            { value: "mock", label: "mock（测试）" },
          ]}
        />
        <input placeholder="Base URL" value={form.baseUrl} onChange={(e) => setForm({ ...form, baseUrl: e.target.value })} />
        <input
          placeholder="API Key（只写，不回显）"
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

function ModelPricing({ model }: { model: LlmModelInfo }) {
  const qc = useQueryClient(); const [error, setError] = useState(''); const [busy, setBusy] = useState(false);
  // 语音(ADR-058)按字符计费:「输入」一栏记每千字符;按次价只在没配字符价时兜底
  const fields = model.modality === 'chat' ? ['pricePromptMilli', 'priceCompletionMilli'] as const : model.modality === 'image' ? ['pricePerImageMilli'] as const : model.modality === 'video' ? ['pricePerCallMilli', 'priceVideo6Milli', 'priceVideo10Milli'] as const : model.modality === 'audio' ? ['pricePromptMilli', 'pricePerCallMilli'] as const : ['pricePerCallMilli'] as const;
  // 视频:配了下方的分辨率分档价就以它为准,这三项只给没配分档价的模型用(ADR-078)
  const labels = { pricePromptMilli: model.modality === 'audio' ? '每千字符' : '输入', priceCompletionMilli: '输出', pricePerImageMilli: '每张', pricePerCallMilli: model.modality === 'audio' ? '按次（未配字符价时）' : '统一按次（覆盖全部规格）', priceVideo6Milli: '6秒', priceVideo10Milli: '10秒' };
  return <form method="post" className="admin-inline-form" onSubmit={async e => {
    e.preventDefault(); if (busy) return; setBusy(true); setError(''); const form = new FormData(e.currentTarget);
    try { await api.adminLlmModelPricing(model.id, Object.fromEntries(fields.map(f => [f, form.get(f) === '' ? null : Number(form.get(f))]))); await qc.invalidateQueries({ queryKey: ['admin', 'llm', 'models'] }); }
    catch (e) { setError(e instanceof Error ? e.message : '保存失败'); } finally { setBusy(false); }
  }}>{fields.map(f => <label key={f}>{labels[f]} <input name={f} type="number" min="0" max="2000000000" defaultValue={model[f] ?? ''} placeholder="未配置" style={{ width: 90 }} /></label>)}<button disabled={busy}>保存价格</button>{error && <span role="alert">{error}</span>}</form>;
}

"use client";

/**
 * 管理端 · 渠道(ADR-082):算力供应商的接入点。地址和密钥可以直接改,不影响绑定的模型和作品里的选择;
 * 有模型时协议不能改,有调用记录后币种不能改、渠道不能删(只能停用)。密钥只写不读。
 */
import {
  useAdminAiChannels,
  useAdminAiCreateChannel,
  useAdminAiDeleteChannel,
  useAdminAiTestChannel,
  useAdminAiUpdateChannel,
} from "@actiwave/api/react";
import type { AiChannelInfo, AiChannelTestResult, AiChannelUpdateInput, Currency } from "@actiwave/api";
import { ListView } from "@/components/list-view";
import { Select } from "@/components/select";
import { SideSheet } from "@/components/side-sheet";
import { useState } from "react";
import { CURRENCY_LABEL, DEFAULT_BASE_URL, PROTOCOL_OPTIONS, type ProtocolValue } from "../labels";

const stamp = (iso: string) =>
  new Date(iso).toLocaleString("zh-CN", { month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hour12: false });

function ChannelStatus({ c }: { c: AiChannelInfo }) {
  if (!c.enabled) return <span className="ai-status off">停用</span>;
  if (c.cooldownUntil) {
    const minutes = Math.max(1, Math.ceil((new Date(c.cooldownUntil).getTime() - Date.now()) / 60_000));
    return (
      <span className="ai-cell-two">
        <span className="ai-status warn">冷却中</span>
        <span className="row-sub">连续 {c.failStreak} 次失败，约 {minutes} 分钟后恢复</span>
      </span>
    );
  }
  return (
    <span className="ai-cell-two">
      <span className="ai-status ok">正常</span>
      {c.lastErrorAt && <span className="row-sub">最近一次错误 {stamp(c.lastErrorAt)}</span>}
    </span>
  );
}

export default function AdminChannelsPage() {
  const { data, isLoading, error } = useAdminAiChannels();
  /** null = 关着;"new" = 新增;否则是在编辑的渠道 id */
  const [editing, setEditing] = useState<string | null>(null);
  const current = editing && editing !== "new" ? data?.items.find((c) => c.id === editing) ?? null : null;
  return (
    <>
      <ListView
        title="渠道"
        toolbar={
          <button type="button" className="graph-btn primary" onClick={() => setEditing("new")}>
            新增渠道
          </button>
        }
        banner={<p className="admin-page-hint">管理算力供应商的接入。地址和密钥可直接修改，不影响已绑定的模型和作品中的选择。</p>}
        error={error instanceof Error ? error.message : null}
        columns={[
          {
            key: "name",
            header: "渠道",
            render: (c) => (
              <span className="ai-cell-two">
                <b>{c.name}</b>
                {c.vendor && <span className="row-sub">{c.vendor}</span>}
              </span>
            ),
          },
          { key: "protocol", header: "协议", render: (c) => <span className="mono">{c.protocol}</span> },
          { key: "currency", header: "币种", render: (c) => CURRENCY_LABEL[c.currency] },
          { key: "status", header: "状态", render: (c) => <ChannelStatus c={c} /> },
          { key: "models", header: "模型", render: (c) => c.modelCount },
          {
            key: "actions",
            header: "",
            align: "right",
            render: (c) => (
              <button type="button" className="graph-btn" onClick={() => setEditing(c.id)}>
                编辑
              </button>
            ),
          },
        ]}
        rows={data?.items}
        getRowKey={(c) => c.id}
        loading={isLoading}
        emptyText="还没有渠道：先新增渠道，再到「模型」页登记模型"
        belowTable={
          <p className="admin-page-hint ai-note">
            同一供应商提供两种协议时，分别登记为两个渠道（如 MiniMax 国内站及其 Anthropic 兼容入口）。有调用记录的渠道只能停用，不能删除。
          </p>
        }
      />
      <ChannelSheet key={editing ?? "closed"} open={editing !== null} channel={current} onClose={() => setEditing(null)} />
    </>
  );
}

function ChannelSheet({ open, channel, onClose }: { open: boolean; channel: AiChannelInfo | null; onClose: () => void }) {
  const create = useAdminAiCreateChannel();
  const update = useAdminAiUpdateChannel();
  const remove = useAdminAiDeleteChannel();
  const test = useAdminAiTestChannel();
  const [name, setName] = useState(channel?.name ?? "");
  const [vendor, setVendor] = useState(channel?.vendor ?? "");
  const [protocol, setProtocol] = useState<ProtocolValue>((channel?.protocol as ProtocolValue | undefined) ?? "minimax");
  const [baseUrl, setBaseUrl] = useState(channel?.baseUrl ?? DEFAULT_BASE_URL.minimax);
  const [apiKey, setApiKey] = useState("");
  const [currency, setCurrency] = useState<Currency>(channel?.currency ?? "CNY");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<AiChannelTestResult | null>(null);

  const isNew = channel === null;
  /** 测试用的是保存过的地址和密钥:改了还没保存时先保存 */
  const unsaved = !!channel && (apiKey !== "" || baseUrl !== channel.baseUrl || protocol !== channel.protocol);
  const protocolLocked = !!channel && channel.modelCount > 0;
  const currencyLocked = !!channel && channel.used;

  const run = async (fn: () => Promise<unknown>, close = true) => {
    setBusy(true);
    setError(null);
    try {
      await fn();
      if (close) onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : "操作失败");
    } finally {
      setBusy(false);
    }
  };

  const save = () =>
    run(async () => {
      if (isNew) {
        await create.mutateAsync({ name, vendor, protocol, baseUrl, apiKey, currency });
        return;
      }
      const patch: AiChannelUpdateInput = {};
      if (name !== channel.name) patch.name = name;
      if (vendor !== channel.vendor) patch.vendor = vendor;
      if (protocol !== channel.protocol) patch.protocol = protocol;
      if (baseUrl !== channel.baseUrl) patch.baseUrl = baseUrl;
      if (apiKey) patch.apiKey = apiKey;
      if (currency !== channel.currency) patch.currency = currency;
      if (Object.keys(patch).length) await update.mutateAsync({ id: channel.id, input: patch });
    });

  const runTest = () =>
    run(async () => {
      setResult(null);
      setResult(await test.mutateAsync(channel!.id));
    }, false);

  return (
    <SideSheet open={open} title={isNew ? "新增渠道" : `编辑渠道 · ${channel.name}`} onClose={onClose} width={520}>
      {!isNew && (
        <p className="graph-panel-hint">
          {channel.modelCount ? `已绑定 ${channel.modelCount} 个模型` : "还没有绑定模型"}
        </p>
      )}
      <label className="ai-field">
        <span className="ai-field-label">名称</span>
        <input value={name} maxLength={50} onChange={(e) => setName(e.target.value)} placeholder="如 JDO" />
      </label>
      <div className="ai-field-row">
        <label className="ai-field">
          <span className="ai-field-label">供应商</span>
          <input value={vendor} maxLength={50} onChange={(e) => setVendor(e.target.value)} placeholder="如 京东云 AICloud" />
        </label>
        <div className="ai-field">
          <span className="ai-field-label">协议</span>
          <Select<ProtocolValue>
            value={protocol}
            disabled={protocolLocked}
            onChange={(p) => {
              setProtocol(p);
              if (isNew) setBaseUrl(DEFAULT_BASE_URL[p]);
            }}
            options={PROTOCOL_OPTIONS.map((o) => ({ value: o.value, label: o.label }))}
          />
          {protocolLocked && <span className="ai-field-hint">已绑定模型，协议不可修改</span>}
        </div>
      </div>
      <label className="ai-field">
        <span className="ai-field-label">接口地址</span>
        <input className="mono" value={baseUrl} maxLength={500} onChange={(e) => setBaseUrl(e.target.value)} />
      </label>
      <label className="ai-field">
        <span className="ai-field-label">{isNew ? "密钥" : "更换密钥"}</span>
        <input
          type="password"
          autoComplete="off"
          value={apiKey}
          maxLength={500}
          onChange={(e) => setApiKey(e.target.value)}
          placeholder={isNew ? "粘贴密钥（仅可写入，不可查看）" : "粘贴新密钥（仅可写入，不可查看）"}
        />
        {!isNew && (
          <span className="ai-field-hint">
            已设置 {channel.apiKeyMasked} · {stamp(channel.keyUpdatedAt)} 更新。保存后立即生效，进行中的视频任务将使用新密钥查询结果。
          </span>
        )}
      </label>
      <div className="ai-field">
        <span className="ai-field-label">结算币种</span>
        <Select<Currency>
          value={currency}
          disabled={currencyLocked}
          onChange={setCurrency}
          options={(Object.keys(CURRENCY_LABEL) as Currency[]).map((value) => ({ value, label: CURRENCY_LABEL[value] }))}
        />
        <span className="ai-field-hint">{currencyLocked ? "产生成本记录后不可修改" : "模型的成本价按这个币种填写"}</span>
      </div>

      {!isNew && (
        <div className="ai-box">
          <div className="ai-box-head">
            <b>连通性测试</b>
            <button type="button" className="graph-btn" disabled={busy || !channel.enabled || unsaved} onClick={runTest}>
              {test.isPending ? "测试中…" : result ? "重新测试" : "测试"}
            </button>
          </div>
          {result && <div className={result.ok ? "ai-test ok" : "ai-test fail"}>{result.message}</div>}
          <span className="ai-field-hint">
            {unsaved
              ? "地址或密钥改了还没保存：保存后再测试。"
              : !channel.enabled
                ? "渠道已停用，启用后才能测试。"
                : "先调用查询接口（不产生费用）；查询接口不可用时，用渠道上的文本模型发送一条极短请求。"}
          </span>
        </div>
      )}
      {!isNew && channel.lastError && (
        <div className="ai-field">
          <span className="ai-field-label">最近一次错误</span>
          <span className="ai-field-hint">
            {channel.lastErrorAt ? `${stamp(channel.lastErrorAt)} · ` : ""}
            {channel.lastError}
          </span>
        </div>
      )}

      {error && <p className="form-error">{error}</p>}
      <div className="graph-panel-actions ai-sheet-actions">
        {!isNew && (
          <span className="ai-actions-left">
            <button
              type="button"
              className="graph-btn danger"
              disabled={busy}
              onClick={() => run(() => update.mutateAsync({ id: channel.id, input: { enabled: !channel.enabled } }))}
            >
              {channel.enabled ? "停用渠道" : "启用渠道"}
            </button>
            {channel.modelCount === 0 && !channel.used && (
              <button
                type="button"
                className="graph-btn danger"
                disabled={busy}
                onClick={() => {
                  if (window.confirm(`删除渠道「${channel.name}」？`)) void run(() => remove.mutateAsync(channel.id));
                }}
              >
                删除
              </button>
            )}
          </span>
        )}
        <button type="button" className="graph-btn" onClick={onClose}>
          取消
        </button>
        <button type="button" className="graph-btn primary" disabled={busy || !name.trim() || !baseUrl.trim() || (isNew && !apiKey)} onClick={save}>
          {busy ? "保存中…" : "保存"}
        </button>
      </div>
    </SideSheet>
  );
}

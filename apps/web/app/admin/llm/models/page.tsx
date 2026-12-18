"use client";

/**
 * 管理端 · 模型(ADR-082):平台向创作者和技能提供的模型。每个模型绑定一个渠道;同一上游模型接入两个渠道时登记为两个模型。
 * 标识(作品里存它)创建后不能改;渠道、上游模型名、模态也不能改,要换渠道用「复制到其他渠道」。
 * 成本价按渠道币种填;售价、折扣在第四期加。
 */
import {
  useAdminAiChannels,
  useAdminAiCopyModel,
  useAdminAiCreateModel,
  useAdminAiDeleteModel,
  useAdminAiModels,
  useAdminAiUpdateModel,
} from "@actiwave/api/react";
import { skillLabel, type AiModality, type AiModelInfo, type AiModelScope, type AiModelUpdateInput, type PriceTable } from "@actiwave/api";
import { ListShell } from "@/components/list-view";
import Link from "next/link";
import { Modal } from "@/components/modal";
import { Select } from "@/components/select";
import { SideSheet } from "@/components/side-sheet";
import { useMemo, useState } from "react";
import { MODALITY_LABEL, MODALITY_ORDER, SCOPE_LABEL, costLines } from "../labels";
import { PriceEditor } from "../price-editor";

type CostState = { table: PriceTable } | { error: string };

/** 起标识用的片段:小写字母数字,其余换成连字符(和迁移起标识的规则一样) */
const slugPart = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");

/** 能开放给创作者:文本、图片、视频,且视频和图片要能力表认识(服务端同样检查) */
const creatorAllowed = (modality: AiModality, known: boolean) =>
  modality === "chat" || ((modality === "image" || modality === "video") && known);

function ScopeChip({ scope }: { scope: AiModelScope }) {
  return <span className={`ai-chip ${scope}`}>{SCOPE_LABEL[scope]}</span>;
}

function Seg<T extends string>({ value, options, onChange }: { value: T; options: Array<{ value: T; label: string; disabled?: boolean }>; onChange: (v: T) => void }) {
  return (
    <div className="ai-seg" role="group">
      {options.map((o) => (
        <button key={o.value} type="button" aria-pressed={o.value === value} disabled={o.disabled} onClick={() => onChange(o.value)}>
          {o.label}
        </button>
      ))}
    </div>
  );
}

export default function AdminModelsPage() {
  const models = useAdminAiModels();
  const [query, setQuery] = useState("");
  /** null = 关着;"new" = 新增;否则是在编辑的模型标识 */
  const [editing, setEditing] = useState<string | null>(null);
  const [copying, setCopying] = useState<AiModelInfo | null>(null);
  const items = models.data?.items;
  const groups = useMemo(() => {
    const q = query.trim().toLowerCase();
    const hit = (m: AiModelInfo) => !q || [m.name, m.key, m.upstream, m.channelName].some((s) => s.toLowerCase().includes(q));
    return MODALITY_ORDER.map((modality) => ({ modality, rows: (items ?? []).filter((m) => m.modality === modality && hit(m)) })).filter((g) => g.rows.length);
  }, [items, query]);
  const current = editing && editing !== "new" ? items?.find((m) => m.key === editing) ?? null : null;

  return (
    <>
      <ListShell
        title="模型"
        toolbar={
          <>
            <input aria-label="搜索模型" placeholder="搜索模型名称或标识" value={query} onChange={(e) => setQuery(e.target.value)} />
            <button type="button" className="graph-btn primary" onClick={() => setEditing("new")}>
              新增模型
            </button>
          </>
        }
        banner={
          <p className="admin-page-hint">
            平台向创作者提供的模型。每个模型绑定一个渠道；同一上游模型接入两个渠道时，登记为两个模型。成本价以渠道币种计。
          </p>
        }
        error={models.error instanceof Error ? models.error.message : null}
        loading={models.isLoading}
        isEmpty={!groups.length}
        emptyText={query ? "没有符合的模型" : "还没有模型：先在「渠道」页新增渠道，再新增模型"}
        pager={null}
      >
        {groups.map((g) => (
          <section key={g.modality} className="ai-group">
            <h2>
              {MODALITY_LABEL[g.modality]} <span className="row-sub">{g.rows.length} 个</span>
            </h2>
            <table className="admin-table">
              <thead>
                <tr>
                  <th>模型</th>
                  <th>渠道 · 上游模型名</th>
                  <th>成本价</th>
                  <th>开放范围</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {g.rows.map((m) => (
                  <tr key={m.key}>
                    <td>
                      <span className="ai-cell-two">
                        <b className={m.scope === "offline" ? "ai-dim" : undefined}>
                          {m.name}
                          {m.scope === "offline" ? "（已下线）" : ""}
                        </b>
                        <span className="row-sub mono">{m.key}</span>
                      </span>
                    </td>
                    <td>
                      <span className="ai-cell-two">
                        <span>
                          {m.channelName}
                          {!m.usable && m.scope !== "offline" && <span className="ai-status warn ai-inline">渠道暂不可用</span>}
                        </span>
                        <span className="row-sub mono">{m.upstream}</span>
                      </span>
                    </td>
                    <td>
                      <span className="ai-cell-lines">
                        {costLines(m.cost, m.currency).map((l) => (
                          <span key={l}>{l}</span>
                        ))}
                      </span>
                    </td>
                    <td>
                      <ScopeChip scope={m.scope} />
                    </td>
                    <td className="right">
                      <button type="button" className="graph-btn" onClick={() => setEditing(m.key)}>
                        编辑
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </section>
        ))}
      </ListShell>
      {editing === "new" ? (
        <CreateModelSheet onClose={() => setEditing(null)} taken={new Set((items ?? []).map((m) => m.key))} />
      ) : (
        <EditModelSheet
          key={editing ?? "closed"}
          model={current}
          onClose={() => setEditing(null)}
          onCopy={(m) => {
            setEditing(null);
            setCopying(m);
          }}
        />
      )}
      {copying && <CopyModelModal model={copying} taken={new Set((items ?? []).map((m) => m.key))} onClose={() => setCopying(null)} />}
    </>
  );
}

function useRunner(onDone: () => void) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const run = async (fn: () => Promise<unknown>) => {
    setBusy(true);
    setError(null);
    try {
      await fn();
      onDone();
    } catch (err) {
      setError(err instanceof Error ? err.message : "操作失败");
    } finally {
      setBusy(false);
    }
  };
  return { busy, error, setError, run };
}

function CreateModelSheet({ onClose, taken }: { onClose: () => void; taken: ReadonlySet<string> }) {
  const channels = useAdminAiChannels();
  const create = useAdminAiCreateModel();
  const { busy, error, run } = useRunner(onClose);
  const list = channels.data?.items ?? [];
  const [channelId, setChannelId] = useState("");
  const [modality, setModality] = useState<AiModality>("video");
  const [upstream, setUpstream] = useState("");
  const [key, setKey] = useState("");
  const [keyTouched, setKeyTouched] = useState(false);
  const [name, setName] = useState("");
  const [nameTouched, setNameTouched] = useState(false);
  const [note, setNote] = useState("");
  const [scope, setScope] = useState<AiModelScope>("internal");
  const [cost, setCost] = useState<CostState>({ error: "请填写成本价" });
  const channel = list.find((c) => c.id === channelId) ?? list[0];

  /** 默认标识:上游模型名;已经有了就加渠道名 */
  const suggestKey = (up: string) => {
    const base = slugPart(up);
    if (!base) return "";
    return taken.has(base) && channel ? `${base}-${slugPart(channel.name)}`.slice(0, 64).replace(/-+$/, "") : base.slice(0, 64).replace(/-+$/, "");
  };
  const effectiveKey = keyTouched ? key : suggestKey(upstream);
  const effectiveName = nameTouched ? name : upstream;

  return (
    <SideSheet open title="新增模型" onClose={onClose} width={580}>
      <div className="ai-field-row">
        <div className="ai-field">
          <span className="ai-field-label">渠道</span>
          <Select
            value={channel?.id ?? ""}
            onChange={setChannelId}
            placeholder="暂无渠道"
            disabled={!list.length}
            options={list.map((c) => ({ value: c.id, label: `${c.name}（${c.protocol}）${c.enabled ? "" : " · 停用"}` }))}
          />
        </div>
        <div className="ai-field">
          <span className="ai-field-label">模态</span>
          <Select<AiModality>
            value={modality}
            onChange={(m) => {
              setModality(m);
              setCost({ error: "请填写成本价" });
              if (scope === "creator" && m !== "chat" && m !== "image" && m !== "video") setScope("internal");
            }}
            options={(MODALITY_ORDER as readonly AiModality[]).map((value) => ({ value, label: MODALITY_LABEL[value] }))}
          />
        </div>
      </div>
      <label className="ai-field">
        <span className="ai-field-label">上游模型名</span>
        <input className="mono" value={upstream} maxLength={200} onChange={(e) => setUpstream(e.target.value)} placeholder="渠道接口里的模型名，如 MiniMax-H3" />
      </label>
      <div className="ai-field-row">
        <label className="ai-field">
          <span className="ai-field-label">显示名称</span>
          <input
            value={effectiveName}
            maxLength={60}
            onChange={(e) => {
              setNameTouched(true);
              setName(e.target.value);
            }}
          />
        </label>
        <label className="ai-field">
          <span className="ai-field-label">标识</span>
          <input
            className="mono"
            value={effectiveKey}
            maxLength={64}
            onChange={(e) => {
              setKeyTouched(true);
              setKey(e.target.value);
            }}
          />
          <span className="ai-field-hint">作品中保存此标识，创建后不可修改</span>
        </label>
      </div>
      <label className="ai-field">
        <span className="ai-field-label">简介（显示在创作者的模型选择器中，可空）</span>
        <input value={note} maxLength={60} onChange={(e) => setNote(e.target.value)} />
      </label>
      <div className="ai-field">
        <span className="ai-field-label">开放范围</span>
        <Seg<AiModelScope>
          value={scope}
          onChange={setScope}
          options={[
            { value: "creator", label: SCOPE_LABEL.creator!, disabled: modality !== "chat" && modality !== "image" && modality !== "video" },
            { value: "internal", label: SCOPE_LABEL.internal! },
          ]}
        />
        <span className="ai-field-hint">视频和图片模型要平台认识它的能力（时长、分辨率、参考图）才能开放给创作者；认不出时保存会提示。</span>
      </div>
      <div className="ai-field">
        <span className="ai-field-label">成本价</span>
        {channel && (
          <PriceEditor
            key={`${modality}:${channel.currency}`}
            modality={modality}
            currency={channel.currency}
            initial={null}
            tierNames={{ resolutions: [], durations: [] }}
            onChange={setCost}
          />
        )}
        {"error" in cost && <span className="ai-field-hint">{cost.error}</span>}
      </div>
      {error && <p className="form-error">{error}</p>}
      <div className="graph-panel-actions ai-sheet-actions">
        <button type="button" className="graph-btn" onClick={onClose}>
          取消
        </button>
        <button
          type="button"
          className="graph-btn primary"
          disabled={busy || !channel || !upstream.trim() || !effectiveKey || !effectiveName.trim() || !("table" in cost)}
          onClick={() =>
            "table" in cost &&
            channel &&
            run(() =>
              create.mutateAsync({
                key: effectiveKey,
                name: effectiveName.trim(),
                modality,
                channelId: channel.id,
                upstream: upstream.trim(),
                cost: cost.table,
                scope,
                note: note.trim() || null,
              }),
            )
          }
        >
          {busy ? "保存中…" : "保存"}
        </button>
      </div>
    </SideSheet>
  );
}

function EditModelSheet({ model, onClose, onCopy }: { model: AiModelInfo | null; onClose: () => void; onCopy: (m: AiModelInfo) => void }) {
  const update = useAdminAiUpdateModel();
  const remove = useAdminAiDeleteModel();
  const { busy, error, run } = useRunner(onClose);
  const [name, setName] = useState(model?.name ?? "");
  const [note, setNote] = useState(model?.note ?? "");
  const [scope, setScope] = useState<AiModelScope>(model?.scope ?? "internal");
  const [cost, setCost] = useState<CostState | null>(null);
  if (!model) return null;
  const canOpen = creatorAllowed(model.modality, model.known);

  const save = () =>
    run(async () => {
      const patch: AiModelUpdateInput = {};
      if (name.trim() !== model.name) patch.name = name.trim();
      if ((note.trim() || null) !== model.note) patch.note = note.trim() || null;
      if (scope !== model.scope) patch.scope = scope;
      if (cost && "table" in cost) patch.cost = cost.table;
      if (Object.keys(patch).length) await update.mutateAsync({ key: model.key, input: patch });
    });

  return (
    <SideSheet open title={`编辑模型 · ${model.name}`} onClose={onClose} width={580}>
      <p className="graph-panel-hint">价格修改对之后受理的调用生效；已受理的调用按受理时的价格结算。</p>
      <div className="ai-field-row">
        <label className="ai-field">
          <span className="ai-field-label">显示名称</span>
          <input value={name} maxLength={60} onChange={(e) => setName(e.target.value)} />
        </label>
        <div className="ai-field">
          <span className="ai-field-label">标识</span>
          <input className="mono" value={model.key} disabled readOnly />
          <span className="ai-field-hint">作品中保存此标识，创建后不可修改</span>
        </div>
      </div>
      <label className="ai-field">
        <span className="ai-field-label">简介（显示在创作者的模型选择器中，可空）</span>
        <input value={note} maxLength={60} onChange={(e) => setNote(e.target.value)} />
      </label>
      <div className="ai-field-row">
        <div className="ai-field">
          <span className="ai-field-label">渠道</span>
          <input value={model.channelName} disabled readOnly />
        </div>
        <div className="ai-field">
          <span className="ai-field-label">上游模型名</span>
          <input className="mono" value={model.upstream} disabled readOnly />
        </div>
      </div>
      <div className="ai-field">
        <span className="ai-field-label">开放范围</span>
        <Seg<AiModelScope>
          value={scope}
          onChange={setScope}
          options={[
            { value: "creator", label: SCOPE_LABEL.creator!, disabled: !canOpen && model.scope !== "creator" },
            { value: "internal", label: SCOPE_LABEL.internal! },
            { value: "offline", label: SCOPE_LABEL.offline! },
          ]}
        />
        <span className="ai-field-hint">
          {scope === "offline"
            ? "下线后，作品中的已选设置保持不变，选择器中显示为灰色「（已下线）」，由创作者另选模型。"
            : !canOpen
              ? "平台不认识这个模型的能力，不能开放给创作者。"
              : "仅限技能内部：创作者的选择器里看不到，技能和小秘书仍可使用。"}
        </span>
      </div>
      <div className="ai-field">
        <span className="ai-field-label">成本价（{model.currency === "USD" ? "美元" : "人民币"}）</span>
        <PriceEditor modality={model.modality} currency={model.currency} initial={model.cost} tierNames={model.tiers} onChange={setCost} />
        {cost && "error" in cost && <span className="ai-field-hint">{cost.error}</span>}
      </div>
      <div className="ai-field">
        <span className="ai-field-label">使用此模型的技能</span>
        {model.skills.length ? (
          <span className="ai-chips">
            {model.skills.map((s) => (
              <Link key={s} href={`/admin/llm/skills/${encodeURIComponent(s)}`} className="ai-chip internal" title={s}>
                {skillLabel(s)}
                {model.defaultFor.includes(s) ? "（默认模型）" : ""}
              </Link>
            ))}
          </span>
        ) : (
          <span className="ai-field-hint">没有技能使用此模型</span>
        )}
      </div>
      {error && <p className="form-error">{error}</p>}
      <div className="graph-panel-actions ai-sheet-actions">
        <span className="ai-actions-left">
          <button type="button" className="graph-btn" disabled={busy} onClick={() => onCopy(model)}>
            复制到其他渠道
          </button>
          {!model.used && !model.skills.length && (
            <button
              type="button"
              className="graph-btn danger"
              disabled={busy}
              onClick={() => {
                if (window.confirm(`删除模型「${model.name}」？作品里选了它的设置会跟着默认走。`)) void run(() => remove.mutateAsync(model.key));
              }}
            >
              删除
            </button>
          )}
        </span>
        <button type="button" className="graph-btn" onClick={onClose}>
          取消
        </button>
        <button type="button" className="graph-btn primary" disabled={busy || !name.trim() || (cost !== null && "error" in cost)} onClick={save}>
          {busy ? "保存中…" : "保存"}
        </button>
      </div>
    </SideSheet>
  );
}

function CopyModelModal({ model, taken, onClose }: { model: AiModelInfo; taken: ReadonlySet<string>; onClose: () => void }) {
  const channels = useAdminAiChannels();
  const copy = useAdminAiCopyModel();
  const { busy, error, run } = useRunner(onClose);
  // 同协议、同币种的其他渠道(成本价原样带过去)
  const targets = (channels.data?.items ?? []).filter((c) => c.id !== model.channelId && c.protocol === model.protocol && c.currency === model.currency);
  const [channelId, setChannelId] = useState("");
  const target = targets.find((c) => c.id === channelId) ?? targets[0];
  const [key, setKey] = useState<string | null>(null);
  const [name, setName] = useState(model.name);
  const suggested = target ? `${slugPart(model.upstream)}-${slugPart(target.name)}`.slice(0, 64).replace(/-+$/, "") : "";
  const effectiveKey = key ?? (taken.has(suggested) ? `${suggested.slice(0, 60)}-2` : suggested);
  return (
    <Modal title={`复制到其他渠道 · ${model.name}`} onClose={onClose} width={480}>
      <p className="graph-panel-hint">在另一个渠道上登记同一个上游模型（{model.upstream}），成本价和简介一并复制，开放范围从「仅限技能内部」开始。</p>
      {targets.length ? (
        <>
          <div className="ai-field">
            <span className="ai-field-label">目标渠道</span>
            <Select value={target?.id ?? ""} onChange={setChannelId} options={targets.map((c) => ({ value: c.id, label: c.name }))} />
          </div>
          <label className="ai-field">
            <span className="ai-field-label">新标识</span>
            <input className="mono" value={effectiveKey} maxLength={64} onChange={(e) => setKey(e.target.value)} />
          </label>
          <label className="ai-field">
            <span className="ai-field-label">显示名称</span>
            <input value={name} maxLength={60} onChange={(e) => setName(e.target.value)} />
          </label>
        </>
      ) : (
        <p className="ai-field-hint">没有协议和币种都相同的其他渠道。先在「渠道」页新增一个。</p>
      )}
      {error && <p className="form-error">{error}</p>}
      <div className="graph-panel-actions">
        <button type="button" className="graph-btn" onClick={onClose}>
          取消
        </button>
        <button
          type="button"
          className="graph-btn primary"
          disabled={busy || !target || !effectiveKey || !name.trim()}
          onClick={() => target && run(() => copy.mutateAsync({ key: model.key, input: { channelId: target.id, key: effectiveKey, name: name.trim() } }))}
        >
          {busy ? "复制中…" : "复制"}
        </button>
      </div>
    </Modal>
  );
}

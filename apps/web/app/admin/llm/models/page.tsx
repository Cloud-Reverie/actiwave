"use client";

/**
 * 管理端 · 模型(ADR-082):平台向创作者和技能提供的模型。每个模型绑定一个渠道;同一上游模型接入两个渠道时登记为两个模型。
 * 标识(作品里存它)创建后不能改;渠道、上游模型名、模态也不能改,要换渠道用「复制到其他渠道」。
 * 成本价按渠道币种填;售价(ADR-085)按系数(成本 × 系数,按汇率折成点数)或手填点数,另有模型折扣(可设到期时间)。
 * 价格修改对之后受理的调用生效;每出一版售价追加一条售价版本,账本记版本号。
 */
import {
  useAdminAiChannels,
  useAdminAiCopyModel,
  useAdminAiCreateModel,
  useAdminAiDeleteModel,
  useAdminAiModelPrices,
  useAdminAiModels,
  useAdminAiUpdateModel,
  useAdminModelBill,
  useAdminPriceSettings,
  useAdminSetPriceSettings,
} from "@actiwave/api/react";
import {
  saleFromCost,
  skillLabel,
  type AiModality,
  type AiModelInfo,
  type AiModelScope,
  type AiModelUpdateInput,
  type Currency,
  type ModelBill,
  type PriceTable,
  type PriceUnit,
} from "@actiwave/api";
import { ListShell } from "@/components/list-view";
import Link from "next/link";
import { Modal } from "@/components/modal";
import { Select } from "@/components/select";
import { SideSheet } from "@/components/side-sheet";
import { useMemo, useState } from "react";
import {
  MODALITY_LABEL,
  MODALITY_ORDER,
  SCOPE_LABEL,
  costLines,
  formatMoney,
  ratioText,
  saleLines,
  unitLabel,
} from "../labels";
import { PriceEditor } from "../price-editor";
import {
  discount as discountText,
  parseDiscount,
  points,
  stamp,
} from "@/lib/usage-format";
import { Tabs } from "@/components/tabs";
import { autoThresholdFor, modelContext, tokensText } from "@/lib/model-context";

type CostState = { table: PriceTable } | { error: string };

/** 起标识用的片段:小写字母数字,其余换成连字符(和迁移起标识的规则一样) */
const slugPart = (s: string) =>
  s
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");

/** 能开放给创作者:文本、图片、视频,且视频和图片要能力表认识(服务端同样检查) */
const creatorAllowed = (modality: AiModality, known: boolean) =>
  modality === "chat" ||
  ((modality === "image" || modality === "video") && known);

/** 文本模型的上下文长度和压缩阈值(ADR-093);都可留空,输入框里灰色显示自动值 */
function ContextFields({
  windowText,
  thresholdText,
  autoWindow,
  onWindow,
  onThreshold,
}: {
  windowText: string;
  thresholdText: string;
  /** 没填上下文长度时用的值;新增模型时还不知道 */
  autoWindow: number | null;
  onWindow: (v: string) => void;
  onThreshold: (v: string) => void;
}) {
  const state = modelContext(windowText, thresholdText, autoWindow);
  const autoThreshold = autoThresholdFor(windowText, autoWindow);
  return (
    <section className="ai-price-section">
      <h3>对话长度</h3>
      <div className="ai-field-row">
        <label className="ai-field">
          <span className="ai-field-label">上下文长度（tokens，可空）</span>
          <input
            inputMode="numeric"
            value={windowText}
            placeholder={autoWindow === null ? "自动" : `自动：${tokensText(autoWindow)}`}
            onChange={(e) => onWindow(e.target.value)}
          />
        </label>
        <label className="ai-field">
          <span className="ai-field-label">压缩阈值（tokens，可空）</span>
          <input
            inputMode="numeric"
            value={thresholdText}
            placeholder={autoThreshold === null ? "自动" : `自动：${tokensText(autoThreshold)}`}
            onChange={(e) => onThreshold(e.target.value)}
          />
        </label>
      </div>
      <span className="ai-field-hint">
        {"error" in state
          ? state.error
          : "小秘书的对话达到压缩阈值时自动整理：先清理较早的读取结果，仍然过长时将较早的对话压成摘要。阈值越低，每一步的费用越少，但整理得越频繁。留空使用自动值。"}
      </span>
    </section>
  );
}

function ScopeChip({ scope }: { scope: AiModelScope }) {
  return <span className={`ai-chip ${scope}`}>{SCOPE_LABEL[scope]}</span>;
}

function Seg<T extends string>({
  value,
  options,
  onChange,
  label,
}: {
  value: T;
  options: Array<{ value: T; label: string; disabled?: boolean }>;
  onChange: (v: T) => void;
  label: string;
}) {
  return (
    <Tabs
      className="ai-seg"
      label={label}
      value={value}
      onChange={onChange}
      items={options}
    />
  );
}

/** 「1.00」这类倍数 → 千分比;空串 → null;写错或超出范围 → NaN */
function parseRatio(text: string, min: number, max: number): number | null {
  const t = text.trim();
  if (!t) return null;
  if (!/^\d+(\.\d{1,3})?$/.test(t)) return Number.NaN;
  const v = Math.round(Number(t) * 1000);
  return v >= min && v <= max ? v : Number.NaN;
}

/** 折扣到期时间 ↔ 日期输入框:「到 12-31」= 本地时间 12-31 当天结束 */
const untilToInput = (iso: string) => {
  const d = new Date(new Date(iso).getTime() - 1);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};
const inputToUntil = (day: string) => {
  const d = new Date(`${day}T00:00:00`);
  d.setDate(d.getDate() + 1);
  return d.toISOString();
};
const untilShort = (iso: string) => untilToInput(iso).slice(5);

/** 北京时间的本月(渠道账单按北京时间分月) */
const beijingMonth = () =>
  new Date(Date.now() + 8 * 3600_000).toISOString().slice(0, 7);

function SaleCell({ model }: { model: AiModelInfo }) {
  const lines = saleLines(model.sale as PriceTable);
  if (!lines.length) return <span className="ai-status warn">未定价</span>;
  return (
    <span className="ai-cell-lines">
      {lines.map((l, i) => (
        <span key={l}>
          {i === 0 && model.priceMode === "manual" ? `手填 ${l}` : l}
        </span>
      ))}
    </span>
  );
}

function DiscountChip({ model }: { model: AiModelInfo }) {
  if (model.discountPermille === 1000) return <span className="ai-dim">—</span>;
  const expired =
    model.discountUntil !== null &&
    new Date(model.discountUntil).getTime() <= Date.now();
  return (
    <span
      className={`ai-chip ${expired ? "offline" : "amber"}`}
      title={expired ? "折扣已过期，按不打折计价" : undefined}
    >
      {discountText(model.discountPermille)}
      {expired
        ? " 已过期"
        : model.discountUntil
          ? ` 到 ${untilShort(model.discountUntil)}`
          : ""}
    </span>
  );
}

export default function AdminModelsPage() {
  const models = useAdminAiModels();
  const [query, setQuery] = useState("");
  /** null = 关着;"new" = 新增;否则是在编辑的模型标识 */
  const [editing, setEditing] = useState<string | null>(null);
  const [copying, setCopying] = useState<AiModelInfo | null>(null);
  const [pricing, setPricing] = useState(false);
  const settings = useAdminPriceSettings();
  const items = models.data?.items;
  const groups = useMemo(() => {
    const q = query.trim().toLowerCase();
    const hit = (m: AiModelInfo) =>
      !q ||
      [m.name, m.key, m.upstream, m.channelName].some((s) =>
        s.toLowerCase().includes(q),
      );
    return MODALITY_ORDER.map((modality) => ({
      modality,
      rows: (items ?? []).filter((m) => m.modality === modality && hit(m)),
    })).filter((g) => g.rows.length);
  }, [items, query]);
  const current =
    editing && editing !== "new"
      ? (items?.find((m) => m.key === editing) ?? null)
      : null;

  return (
    <>
      <ListShell
        title="模型"
        toolbar={
          <>
            <input
              aria-label="搜索模型"
              placeholder="搜索模型名称或标识"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
            <button
              type="button"
              className="graph-btn"
              onClick={() => setPricing(true)}
            >
              售价设置
            </button>
            <button
              type="button"
              className="graph-btn primary"
              onClick={() => setEditing("new")}
            >
              新增模型
            </button>
          </>
        }
        banner={
          <p className="admin-page-hint">
            平台向创作者提供的模型。每个模型绑定一个渠道；同一上游模型接入两个渠道时，登记为两个模型。成本价以渠道币种计，售价以点数计（1
            点 = 0.01 美元）。
            {settings.data &&
              `平台默认售价系数 ${ratioText(settings.data.saleCoefficientPermille)}，汇率 1 美元 = ${ratioText(settings.data.usdRatePermille)} 元，在「售价设置」中修改。`}
          </p>
        }
        error={models.error instanceof Error ? models.error.message : null}
        loading={models.isLoading}
        isEmpty={!groups.length}
        emptyText={
          query
            ? "没有符合的模型"
            : "还没有模型：先在「渠道」页新增渠道，再新增模型"
        }
        pager={null}
      >
        {groups.map((g) => (
          <section key={g.modality} className="ai-group">
            <h2>
              {MODALITY_LABEL[g.modality]}{" "}
              <span className="row-sub">{g.rows.length} 个</span>
            </h2>
            <table className="admin-table">
              <thead>
                <tr>
                  <th>模型</th>
                  <th>渠道 · 上游模型名</th>
                  <th>成本价</th>
                  <th>售价</th>
                  <th>倍率</th>
                  <th>折扣</th>
                  <th>开放范围</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {g.rows.map((m) => (
                  <tr key={m.key}>
                    <td>
                      <span className="ai-cell-two">
                        <b
                          className={
                            m.scope === "offline" ? "ai-dim" : undefined
                          }
                        >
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
                          {!m.usable && m.scope !== "offline" && (
                            <span className="ai-status warn ai-inline">
                              渠道暂不可用
                            </span>
                          )}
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
                      <SaleCell model={m} />
                    </td>
                    <td>
                      {m.ratioPermille !== null
                        ? ratioText(m.ratioPermille)
                        : "—"}
                      {m.belowCost && (
                        <span className="ai-chip bad ai-inline">低于成本</span>
                      )}
                    </td>
                    <td>
                      <DiscountChip model={m} />
                    </td>
                    <td>
                      <ScopeChip scope={m.scope} />
                    </td>
                    <td className="right">
                      <button
                        type="button"
                        className="graph-btn"
                        onClick={() => setEditing(m.key)}
                      >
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
        <CreateModelSheet
          onClose={() => setEditing(null)}
          taken={new Set((items ?? []).map((m) => m.key))}
        />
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
      {copying && (
        <CopyModelModal
          model={copying}
          taken={new Set((items ?? []).map((m) => m.key))}
          onClose={() => setCopying(null)}
        />
      )}
      {pricing && settings.data && (
        <PriceSettingsModal
          initial={settings.data}
          onClose={() => setPricing(false)}
        />
      )}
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

function CreateModelSheet({
  onClose,
  taken,
}: {
  onClose: () => void;
  taken: ReadonlySet<string>;
}) {
  const channels = useAdminAiChannels();
  const create = useAdminAiCreateModel();
  const { busy, error, run } = useRunner(onClose);
  // 内置的「创作者本机」上不能新增模型
  const list = (channels.data?.items ?? []).filter((c) => !c.builtin);
  const [channelId, setChannelId] = useState("");
  const [modality, setModality] = useState<AiModality>("video");
  const [upstream, setUpstream] = useState("");
  const [key, setKey] = useState("");
  const [keyTouched, setKeyTouched] = useState(false);
  const [name, setName] = useState("");
  const [nameTouched, setNameTouched] = useState(false);
  const [windowText, setWindowText] = useState("");
  const [thresholdText, setThresholdText] = useState("");
  const [note, setNote] = useState("");
  const [scope, setScope] = useState<AiModelScope>("internal");
  const [cost, setCost] = useState<CostState>({ error: "请填写成本价" });
  const channel = list.find((c) => c.id === channelId) ?? list[0];

  /** 默认标识:上游模型名;已经有了就加渠道名 */
  const suggestKey = (up: string) => {
    const base = slugPart(up);
    if (!base) return "";
    return taken.has(base) && channel
      ? `${base}-${slugPart(channel.name)}`.slice(0, 64).replace(/-+$/, "")
      : base.slice(0, 64).replace(/-+$/, "");
  };
  const effectiveKey = keyTouched ? key : suggestKey(upstream);
  const effectiveName = nameTouched ? name : upstream;
  const context =
    modality === "chat"
      ? modelContext(windowText, thresholdText, null)
      : { contextWindow: null, compactThreshold: null };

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
            options={list.map((c) => ({
              value: c.id,
              label: `${c.name}（${c.protocol}）${c.enabled ? "" : " · 停用"}`,
            }))}
          />
        </div>
        <div className="ai-field">
          <span className="ai-field-label">模态</span>
          <Select<AiModality>
            value={modality}
            onChange={(m) => {
              setModality(m);
              setCost({ error: "请填写成本价" });
              if (
                scope === "creator" &&
                m !== "chat" &&
                m !== "image" &&
                m !== "video"
              )
                setScope("internal");
            }}
            options={(MODALITY_ORDER as readonly AiModality[]).map((value) => ({
              value,
              label: MODALITY_LABEL[value],
            }))}
          />
        </div>
      </div>
      <label className="ai-field">
        <span className="ai-field-label">上游模型名</span>
        <input
          className="mono"
          value={upstream}
          maxLength={200}
          onChange={(e) => setUpstream(e.target.value)}
          placeholder="渠道接口里的模型名，如 MiniMax-H3"
        />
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
          <span className="ai-field-hint">
            作品中保存此标识，创建后不可修改
          </span>
        </label>
      </div>
      <label className="ai-field">
        <span className="ai-field-label">
          简介（显示在创作者的模型选择器中，可空）
        </span>
        <input
          value={note}
          maxLength={60}
          onChange={(e) => setNote(e.target.value)}
        />
      </label>
      <div className="ai-field">
        <span className="ai-field-label">开放范围</span>
        <Seg<AiModelScope>
          label="开放范围"
          value={scope}
          onChange={setScope}
          options={[
            {
              value: "creator",
              label: SCOPE_LABEL.creator!,
              disabled:
                modality !== "chat" &&
                modality !== "image" &&
                modality !== "video",
            },
            { value: "internal", label: SCOPE_LABEL.internal! },
          ]}
        />
        <span className="ai-field-hint">
          视频和图片模型要平台认识它的能力（时长、分辨率、参考图）才能开放给创作者；认不出时保存会提示。
        </span>
      </div>
      {modality === "chat" && (
        <ContextFields
          windowText={windowText}
          thresholdText={thresholdText}
          autoWindow={null}
          onWindow={setWindowText}
          onThreshold={setThresholdText}
        />
      )}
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
          disabled={
            busy ||
            !channel ||
            !upstream.trim() ||
            !effectiveKey ||
            !effectiveName.trim() ||
            !("table" in cost) ||
            "error" in context
          }
          onClick={() =>
            "table" in cost &&
            channel &&
            !("error" in context) &&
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
                ...context,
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

function EditModelSheet({
  model,
  onClose,
  onCopy,
}: {
  model: AiModelInfo | null;
  onClose: () => void;
  onCopy: (m: AiModelInfo) => void;
}) {
  const update = useAdminAiUpdateModel();
  const remove = useAdminAiDeleteModel();
  const settings = useAdminPriceSettings();
  const { busy, error, run } = useRunner(onClose);
  const [name, setName] = useState(model?.name ?? "");
  const [note, setNote] = useState(model?.note ?? "");
  const [scope, setScope] = useState<AiModelScope>(model?.scope ?? "internal");
  const [cost, setCost] = useState<CostState | null>(null);
  /** 「对照渠道账单」填入的成本价:换一次 seed 让成本价编辑器按它重新开始 */
  const [costSeed, setCostSeed] = useState<{
    n: number;
    table: PriceTable;
  } | null>(null);
  const [mode, setMode] = useState<AiModelInfo["priceMode"]>(
    model?.priceMode ?? "coefficient",
  );
  const [coefText, setCoefText] = useState(
    model?.priceCoefficientPermille != null
      ? ratioText(model.priceCoefficientPermille)
      : "",
  );
  const [sale, setSale] = useState<CostState | null>(null);
  const [discText, setDiscText] = useState(
    model ? ratioText(model.discountPermille) : "1.00",
  );
  const [untilText, setUntilText] = useState(
    model?.discountUntil ? untilToInput(model.discountUntil) : "",
  );
  const [windowText, setWindowText] = useState(
    tokensText(model?.contextWindow ?? null),
  );
  const [thresholdText, setThresholdText] = useState(
    tokensText(model?.compactThreshold ?? null),
  );
  const [billOpen, setBillOpen] = useState(false);
  if (!model) return null;
  /** 「我的 Codex」的两个模型(ADR-092):平台内置,价格固定为 0,不能复制、不能删 */
  const isLocal = model.protocol === "creator-local";
  const canOpen = isLocal || creatorAllowed(model.modality, model.known);
  const rate = settings.data?.usdRatePermille ?? 7000;
  const platformCoef = settings.data?.saleCoefficientPermille ?? 1000;
  const coef = parseRatio(coefText, 1, 100_000);
  const disc = parseDiscount(discText);
  const until = untilText ? inputToUntil(untilText) : null;
  const costTable = cost && "table" in cost ? cost.table : model.cost;
  const saleTable =
    mode === "coefficient"
      ? Number.isNaN(coef)
        ? null
        : saleFromCost(costTable, model.currency, coef ?? platformCoef, rate)
      : sale && "table" in sale
        ? sale.table
        : (model.sale as PriceTable);
  const context = modelContext(
    windowText,
    thresholdText,
    model.autoContextWindow,
  );
  const invalid =
    !name.trim() ||
    (model.modality === "chat" && "error" in context) ||
    (cost !== null && "error" in cost) ||
    (mode === "coefficient" && Number.isNaN(coef)) ||
    (mode === "manual" && sale !== null && "error" in sale) ||
    disc === null;

  const save = () =>
    run(async () => {
      const patch: AiModelUpdateInput = {};
      if (name.trim() !== model.name) patch.name = name.trim();
      if ((note.trim() || null) !== model.note)
        patch.note = note.trim() || null;
      if (scope !== model.scope) patch.scope = scope;
      if (cost && "table" in cost) patch.cost = cost.table;
      if (mode !== model.priceMode) patch.priceMode = mode;
      if (
        mode === "coefficient" &&
        !Number.isNaN(coef) &&
        coef !== model.priceCoefficientPermille
      )
        patch.priceCoefficientPermille = coef;
      if (mode === "manual") {
        if (sale && "table" in sale) patch.sale = sale.table;
        // 从按系数改成手填、没动售价:以现在的售价为起点
        else if (model.priceMode !== "manual" && model.sale.length)
          patch.sale = model.sale as PriceTable;
      }
      if (disc !== null && disc !== model.discountPermille)
        patch.discountPermille = disc;
      if (until !== model.discountUntil) patch.discountUntil = until;
      if (model.modality === "chat" && !("error" in context)) {
        if (context.contextWindow !== model.contextWindow)
          patch.contextWindow = context.contextWindow;
        if (context.compactThreshold !== model.compactThreshold)
          patch.compactThreshold = context.compactThreshold;
      }
      if (Object.keys(patch).length)
        await update.mutateAsync({ key: model.key, input: patch });
    });

  return (
    <SideSheet
      open
      title={`编辑模型 · ${model.name}`}
      onClose={onClose}
      width={640}
    >
      <p className="graph-panel-hint">
        价格修改对之后受理的调用生效；已受理的调用按受理时的价格结算。
      </p>
      <div className="ai-field-row">
        <label className="ai-field">
          <span className="ai-field-label">显示名称</span>
          <input
            value={name}
            maxLength={60}
            onChange={(e) => setName(e.target.value)}
          />
        </label>
        <div className="ai-field">
          <span className="ai-field-label">标识</span>
          <input className="mono" value={model.key} disabled readOnly />
          <span className="ai-field-hint">
            作品中保存此标识，创建后不可修改
          </span>
        </div>
      </div>
      <label className="ai-field">
        <span className="ai-field-label">
          简介（显示在创作者的模型选择器中，可空）
        </span>
        <input
          value={note}
          maxLength={60}
          onChange={(e) => setNote(e.target.value)}
        />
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
          label="开放范围"
          value={scope}
          onChange={setScope}
          options={[
            {
              value: "creator",
              label: SCOPE_LABEL.creator!,
              disabled: !canOpen && model.scope !== "creator",
            },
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

      {model.modality === "chat" && (
        <ContextFields
          windowText={windowText}
          thresholdText={thresholdText}
          autoWindow={model.autoContextWindow}
          onWindow={setWindowText}
          onThreshold={setThresholdText}
        />
      )}

      {isLocal ? (
        <section className="ai-price-section">
          <h3>价格</h3>
          <span className="ai-field-hint">
            「我的 Codex」使用创作者自己电脑上的 Codex 和创作者自己的 ChatGPT
            套餐：不扣点数，平台成本记为 ¥0，价格固定为
            0。不想开放时可以下线此模型，或在「渠道」页停用「创作者本机」。
          </span>
        </section>
      ) : (
        <>
          <section className="ai-price-section">
            <div className="ai-price-head">
              <h3>成本价与售价</h3>
              <span className="ai-price-tools">
                <button
                  type="button"
                  className="graph-btn"
                  aria-expanded={billOpen}
                  onClick={() => setBillOpen((v) => !v)}
                >
                  对照渠道账单
                </button>
                <Seg<AiModelInfo["priceMode"]>
                  label="计价方式"
                  value={mode}
                  onChange={setMode}
                  options={[
                    { value: "coefficient", label: "按系数" },
                    { value: "manual", label: "手填" },
                  ]}
                />
              </span>
            </div>
            {billOpen && (
              <BillCheck
                model={model}
                cost={costTable}
                onFill={(table) => {
                  setCostSeed((s) => ({ n: (s?.n ?? 0) + 1, table }));
                  setCost({ table });
                }}
              />
            )}
            <div className="ai-field">
              <span className="ai-field-label">
                成本价（{model.currency === "USD" ? "美元" : "人民币"}）
              </span>
              <PriceEditor
                key={costSeed?.n ?? 0}
                modality={model.modality}
                currency={model.currency}
                initial={costSeed?.table ?? model.cost}
                tierNames={model.tiers}
                onChange={setCost}
              />
              {cost && "error" in cost && (
                <span className="ai-field-hint">{cost.error}</span>
              )}
            </div>
            {mode === "coefficient" ? (
              <div className="ai-price-coef">
                <label className="ai-field">
                  <span className="ai-field-label">系数</span>
                  <span className="ai-money">
                    <input
                      inputMode="decimal"
                      value={coefText}
                      placeholder={ratioText(platformCoef)}
                      onChange={(e) => setCoefText(e.target.value)}
                    />
                    × 成本
                  </span>
                </label>
                <span className="ai-field-hint">
                  {Number.isNaN(coef)
                    ? "系数写得不对：填 0.001～100 之间的数，最多三位小数；留空表示使用平台默认。"
                    : `留空表示使用平台默认 ${ratioText(platformCoef)}；汇率 1 美元 = ${ratioText(rate)} 元。成本或汇率变化时，自动生成新的售价版本。`}
                </span>
              </div>
            ) : (
              <div className="ai-field">
                <span className="ai-field-label">
                  售价（点数，1 点 = 0.01 美元）
                </span>
                <PriceEditor
                  kind="sale"
                  modality={model.modality}
                  currency={model.currency}
                  initial={model.sale as PriceTable}
                  tierNames={model.tiers}
                  onChange={setSale}
                />
                {sale && "error" in sale ? (
                  <span className="ai-field-hint">{sale.error}</span>
                ) : (
                  <span className="ai-field-hint">
                    手填的售价不随成本和汇率变化。
                  </span>
                )}
              </div>
            )}
            {saleTable && (
              <PricePreview
                cost={costTable}
                sale={saleTable}
                currency={model.currency}
                rate={rate}
                discount={disc ?? 1000}
              />
            )}
          </section>

          <section className="ai-price-section">
            <h3>模型折扣</h3>
            <div className="ai-price-coef">
              <label className="ai-field">
                <span className="ai-field-label">折扣</span>
                <span className="ai-money">
                  ×
                  <input
                    inputMode="decimal"
                    aria-label="模型折扣"
                    value={discText}
                    onChange={(e) => setDiscText(e.target.value)}
                  />
                </span>
              </label>
              <label className="ai-field">
                <span className="ai-field-label">有效期至（可空）</span>
                <input
                  type="date"
                  aria-label="折扣有效期"
                  value={untilText}
                  onChange={(e) => setUntilText(e.target.value)}
                />
              </label>
            </div>
            <span className="ai-field-hint">
              {disc === null
                ? "折扣写得不对：填 0～1 之间的数，如 0.8。"
                : "不改变标价，创作者同时看到标价和折后价。与额度池、套餐的折扣相乘，乘积低于成本时标红提示。到期后按不打折计价。"}
            </span>
          </section>
        </>
      )}

      <div className="ai-field">
        <span className="ai-field-label">使用此模型的技能</span>
        {model.skills.length ? (
          <span className="ai-chips">
            {model.skills.map((s) => (
              <Link
                key={s}
                href={`/admin/llm/skills/${encodeURIComponent(s)}`}
                className="ai-chip internal"
                title={s}
              >
                {skillLabel(s)}
                {model.defaultFor.includes(s) ? "（默认模型）" : ""}
              </Link>
            ))}
          </span>
        ) : (
          <span className="ai-field-hint">没有技能使用此模型</span>
        )}
      </div>
      <PriceVersions modelKey={model.key} />
      {error && <p className="form-error">{error}</p>}
      <div className="graph-panel-actions ai-sheet-actions">
        <span className="ai-actions-left">
          {!isLocal && (
            <button
              type="button"
              className="graph-btn"
              disabled={busy}
              onClick={() => onCopy(model)}
            >
              复制到其他渠道
            </button>
          )}
          {!isLocal && !model.used && !model.skills.length && (
            <button
              type="button"
              className="graph-btn danger"
              disabled={busy}
              onClick={() => {
                if (
                  window.confirm(
                    `删除模型「${model.name}」？作品里选了它的设置会跟着默认走。`,
                  )
                )
                  void run(() => remove.mutateAsync(model.key));
              }}
            >
              删除
            </button>
          )}
        </span>
        <button type="button" className="graph-btn" onClick={onClose}>
          取消
        </button>
        <button
          type="button"
          className="graph-btn primary"
          disabled={busy || invalid}
          onClick={save}
        >
          {busy ? "保存中…" : "保存"}
        </button>
      </div>
    </SideSheet>
  );
}

/** 成本价和售价逐档对照:倍率 = 售价 ÷ 成本折合的点数;乘上模型折扣低于 1 标红 */
function PricePreview({
  cost,
  sale,
  currency,
  rate,
  discount,
}: {
  cost: PriceTable;
  sale: PriceTable;
  currency: Currency;
  rate: number;
  discount: number;
}) {
  const base = saleFromCost(cost, currency, 1000, rate);
  const rows: Array<{
    unit: PriceUnit;
    tier: string | null;
    cost: number | undefined;
    sale: number | undefined;
    base: number | undefined;
  }> = [];
  for (const e of cost) {
    const s = sale.find((x) => x.unit === e.unit);
    const b = base.find((x) => x.unit === e.unit);
    if (e.tiers) {
      for (const [tier, v] of Object.entries(e.tiers))
        rows.push({
          unit: e.unit,
          tier,
          cost: v,
          sale: s?.tiers?.[tier] ?? s?.price,
          base: b?.tiers?.[tier],
        });
    } else
      rows.push({
        unit: e.unit,
        tier: null,
        cost: e.price,
        sale: s?.price,
        base: b?.price,
      });
  }
  for (const e of sale) {
    if (cost.some((c) => c.unit === e.unit)) continue;
    if (e.tiers)
      for (const [tier, v] of Object.entries(e.tiers))
        rows.push({
          unit: e.unit,
          tier,
          cost: undefined,
          sale: v,
          base: undefined,
        });
    else
      rows.push({
        unit: e.unit,
        tier: null,
        cost: undefined,
        sale: e.price,
        base: undefined,
      });
  }
  if (!rows.length) return null;
  return (
    <table className="admin-table compact ai-price-preview">
      <thead>
        <tr>
          <th>计价单位</th>
          <th>分档</th>
          <th>成本价</th>
          <th>售价</th>
          <th>倍率</th>
        </tr>
      </thead>
      <tbody>
        {rows.map((r) => {
          const ratio =
            r.sale !== undefined && r.base
              ? Math.floor((r.sale * 1000) / r.base)
              : null;
          const below = ratio !== null && ratio * discount < 1_000_000;
          return (
            <tr key={`${r.unit}:${r.tier ?? ""}`}>
              <td>{unitLabel(r.unit)}</td>
              <td className="mono">{r.tier ?? "—"}</td>
              <td>
                {r.cost !== undefined ? (
                  formatMoney(r.cost, currency)
                ) : (
                  <span className="ai-dim">未配置</span>
                )}
              </td>
              <td>
                {r.sale !== undefined ? (
                  points(r.sale)
                ) : (
                  <span className="ai-dim">未配置</span>
                )}
              </td>
              <td>
                {ratio !== null ? ratioText(ratio) : "—"}
                {below && (
                  <span className="ai-chip bad ai-inline">低于成本</span>
                )}
              </td>
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}

const BILL_UNITS: Array<
  [
    keyof NonNullable<NonNullable<ModelBill["bill"]>["unitPrices"]>,
    PriceUnit,
    string,
  ]
> = [
  ["input", "input_mtok", "入"],
  ["output", "output_mtok", "出"],
  ["cacheRead", "cache_read_mtok", "缓存读"],
  ["cacheWrite", "cache_write_mtok", "缓存写"],
];

/** 对照渠道账单:本月这个模型在渠道账单里的合计、渠道单价,对照平台记录的成本;文本模型可一键填入成本价 */
function BillCheck({
  model,
  cost,
  onFill,
}: {
  model: AiModelInfo;
  cost: PriceTable;
  onFill: (table: PriceTable) => void;
}) {
  const month = beijingMonth();
  const bill = useAdminModelBill(model.key, month);
  const money = (micro: number) => formatMoney(micro, model.currency);
  const d = bill.data;
  if (bill.isLoading) return <div className="ai-bill-card">读取中…</div>;
  if (bill.error)
    return (
      <div className="ai-bill-card bad">
        {bill.error instanceof Error ? bill.error.message : "读取失败"}
      </div>
    );
  if (!d) return null;
  if (!d.billApi) {
    return (
      <div className="ai-bill-card">
        渠道「{model.channelName}」没有账单接口。请在「用量与对账 ·
        渠道对账」中手填月度账单，按渠道核对成本。
      </div>
    );
  }
  const b = d.bill;
  if (!b) {
    return (
      <div className="ai-bill-card">
        本月渠道账单中还没有「{model.upstream}」。账单每天自动读取
        {d.billReadAt ? `，最近一次读取于 ${stamp(d.billReadAt)}` : ""}
        {d.billError ? `；上次读取失败：${d.billError}` : ""}。
      </div>
    );
  }
  const fill: PriceTable | null =
    model.modality === "chat" && b.unitPrices
      ? BILL_UNITS.flatMap(([k, unit]) =>
          b.unitPrices![k] !== undefined
            ? [{ unit, price: b.unitPrices![k]! }]
            : [],
        )
      : null;
  const same =
    fill !== null &&
    fill.every((e) => cost.find((c) => c.unit === e.unit)?.price === e.price);
  const usageText =
    b.usageUnit === "token" && model.modality !== "chat"
      ? `${(b.usage / 10_000).toLocaleString("en-US", { maximumFractionDigits: 1 })} 万 token`
      : model.modality === "chat"
        ? `入 ${(b.inputTokens / 10_000).toLocaleString("en-US", { maximumFractionDigits: 1 })} 万 · 出 ${(b.outputTokens / 10_000).toLocaleString("en-US", { maximumFractionDigits: 1 })} 万 token`
        : `用量 ${b.usage.toLocaleString("en-US")}${b.usageUnit ? ` ${b.usageUnit}` : ""}`;
  const rebate =
    b.originalMicro > 0 && b.settledMicro < b.originalMicro
      ? `，渠道折扣 ${ratioText(Math.round((b.settledMicro * 1000) / b.originalMicro))}`
      : "";
  return (
    <div className="ai-bill-card">
      <div className="ai-bill-head">
        <b>
          渠道账单 · {model.channelName} · {Number(month.slice(5))} 月
        </b>
        <span className="ai-dim">数据截至 {d.through}</span>
      </div>
      <div>
        {b.requests.toLocaleString("en-US")} 次 · {usageText} · 结算{" "}
        {money(b.settledMicro)}（原价 {money(b.originalMicro)}
        {rebate}）
      </div>
      <div className="ai-dim">
        平台记录：{d.recorded.calls.toLocaleString("en-US")} 次 · 成本{" "}
        {money(d.recorded.costMicro)}
      </div>
      {fill && fill.length > 0 && (
        <div className="ai-bill-row">
          <span>
            渠道单价：
            {fill
              .map(
                (e) =>
                  `${BILL_UNITS.find((u) => u[1] === e.unit)![2]} ${money(e.price!)}`,
              )
              .join(" · ")}{" "}
            / 百万 token
          </span>
          {same ? (
            <span className="ai-status ok">与当前成本价一致</span>
          ) : (
            <button
              type="button"
              className="graph-btn"
              onClick={() => onFill(fill)}
            >
              填入成本价
            </button>
          )}
        </div>
      )}
      {b.mediaUnit && (
        <div>
          渠道单价 {money(b.mediaUnit.micro)} {b.mediaUnit.spec}（仅用于核对）
        </div>
      )}
      {model.modality === "video" && b.usageUnit === "token" && b.usage > 0 && (
        <div>
          折合 {money(Math.round((b.settledMicro * 1_000_000) / b.usage))} /
          百万 token（各分辨率混合，按结算价）
        </div>
      )}
      <div className="ai-dim">
        {model.modality === "chat"
          ? "文本模型账单含分项单价，可一键填入成本价；保存后生成新的售价版本。"
          : "视频和图片账单按模型汇总，无法区分分辨率，因此仅用于核对，不自动填入。"}
      </div>
    </div>
  );
}

/** 售价版本:只追加,账本中每笔调用记录所用版本 */
function PriceVersions({ modelKey }: { modelKey: string }) {
  const prices = useAdminAiModelPrices(modelKey);
  const items = prices.data?.items ?? [];
  return (
    <section className="ai-price-section">
      <h3>售价版本</h3>
      <span className="ai-field-hint">
        只追加，不可修改；账本中每笔调用记录所用版本。
      </span>
      {items.length ? (
        <table className="admin-table compact">
          <thead>
            <tr>
              <th>版本</th>
              <th>定价方式</th>
              <th>售价</th>
              <th>生效时间</th>
              <th>操作人</th>
            </tr>
          </thead>
          <tbody>
            {items.map((v, i) => (
              <tr key={`${v.version}:${v.createdAt}`}>
                <td title={v.version}>
                  v{items.length - i}
                  {i === 0 ? "（当前）" : ""}
                </td>
                <td>
                  {v.mode === "manual"
                    ? "手填"
                    : `按系数 ${ratioText(v.coefficientPermille ?? 1000)}${v.usdRatePermille ? ` · 汇率 ${ratioText(v.usdRatePermille)}` : ""}`}
                </td>
                <td>
                  <span className="ai-cell-lines">
                    {saleLines(v.table as PriceTable).map((l) => (
                      <span key={l}>{l}</span>
                    ))}
                  </span>
                </td>
                <td>{stamp(v.createdAt)}</td>
                <td>{v.createdBy ?? "系统"}</td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : (
        <span className="ai-field-hint">
          {prices.isLoading ? "读取中…" : "还没有售价版本"}
        </span>
      )}
    </section>
  );
}

/** 售价设置:平台默认售价系数和美元汇率;保存后按系数定价的模型立即出新的售价版本 */
function PriceSettingsModal({
  initial,
  onClose,
}: {
  initial: { saleCoefficientPermille: number; usdRatePermille: number };
  onClose: () => void;
}) {
  const save = useAdminSetPriceSettings();
  const { busy, error, run } = useRunner(onClose);
  const [coefText, setCoefText] = useState(
    ratioText(initial.saleCoefficientPermille),
  );
  const [rateText, setRateText] = useState(ratioText(initial.usdRatePermille));
  const coef = parseRatio(coefText, 1, 100_000);
  const rate = parseRatio(rateText, 1000, 100_000);
  const ok =
    coef !== null &&
    !Number.isNaN(coef) &&
    rate !== null &&
    !Number.isNaN(rate);
  return (
    <Modal title="售价设置" onClose={onClose} width={480}>
      <p className="graph-panel-hint">
        按系数定价的模型：售价 = 成本 × 系数，再按汇率折成点数（1 点 = 0.01
        美元）。保存后这些模型立即生成新的售价版本，对之后受理的调用生效；手填售价的模型不受影响。
      </p>
      <div className="ai-field-row">
        <label className="ai-field">
          <span className="ai-field-label">平台默认售价系数</span>
          <span className="ai-money">
            <input
              inputMode="decimal"
              value={coefText}
              onChange={(e) => setCoefText(e.target.value)}
            />
            × 成本
          </span>
          <span className="ai-field-hint">内测期为 1.00（按成本价出售）</span>
        </label>
        <label className="ai-field">
          <span className="ai-field-label">美元汇率</span>
          <span className="ai-money">
            1 美元 =
            <input
              inputMode="decimal"
              value={rateText}
              onChange={(e) => setRateText(e.target.value)}
            />
            元
          </span>
        </label>
      </div>
      {!ok && (
        <p className="ai-field-hint">
          系数填 0.001～100，汇率填 1～100，最多三位小数。
        </p>
      )}
      {error && <p className="form-error">{error}</p>}
      <div className="graph-panel-actions">
        <button type="button" className="graph-btn" onClick={onClose}>
          取消
        </button>
        <button
          type="button"
          className="graph-btn primary"
          disabled={busy || !ok}
          onClick={() =>
            ok &&
            run(() =>
              save.mutateAsync({
                saleCoefficientPermille: coef,
                usdRatePermille: rate,
              }),
            )
          }
        >
          {busy ? "保存中…" : "保存"}
        </button>
      </div>
    </Modal>
  );
}

function CopyModelModal({
  model,
  taken,
  onClose,
}: {
  model: AiModelInfo;
  taken: ReadonlySet<string>;
  onClose: () => void;
}) {
  const channels = useAdminAiChannels();
  const copy = useAdminAiCopyModel();
  const { busy, error, run } = useRunner(onClose);
  // 同协议、同币种的其他渠道(成本价原样带过去)
  const targets = (channels.data?.items ?? []).filter(
    (c) =>
      c.id !== model.channelId &&
      c.protocol === model.protocol &&
      c.currency === model.currency,
  );
  const [channelId, setChannelId] = useState("");
  const target = targets.find((c) => c.id === channelId) ?? targets[0];
  const [key, setKey] = useState<string | null>(null);
  const [name, setName] = useState(model.name);
  const suggested = target
    ? `${slugPart(model.upstream)}-${slugPart(target.name)}`
        .slice(0, 64)
        .replace(/-+$/, "")
    : "";
  const effectiveKey =
    key ?? (taken.has(suggested) ? `${suggested.slice(0, 60)}-2` : suggested);
  return (
    <Modal
      title={`复制到其他渠道 · ${model.name}`}
      onClose={onClose}
      width={480}
    >
      <p className="graph-panel-hint">
        在另一个渠道上登记同一个上游模型（{model.upstream}
        ），成本价和简介一并复制，开放范围从「仅限技能内部」开始。
      </p>
      {targets.length ? (
        <>
          <div className="ai-field">
            <span className="ai-field-label">目标渠道</span>
            <Select
              value={target?.id ?? ""}
              onChange={setChannelId}
              options={targets.map((c) => ({ value: c.id, label: c.name }))}
            />
          </div>
          <label className="ai-field">
            <span className="ai-field-label">新标识</span>
            <input
              className="mono"
              value={effectiveKey}
              maxLength={64}
              onChange={(e) => setKey(e.target.value)}
            />
          </label>
          <label className="ai-field">
            <span className="ai-field-label">显示名称</span>
            <input
              value={name}
              maxLength={60}
              onChange={(e) => setName(e.target.value)}
            />
          </label>
        </>
      ) : (
        <p className="ai-field-hint">
          没有协议和币种都相同的其他渠道。先在「渠道」页新增一个。
        </p>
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
          onClick={() =>
            target &&
            run(() =>
              copy.mutateAsync({
                key: model.key,
                input: {
                  channelId: target.id,
                  key: effectiveKey,
                  name: name.trim(),
                },
              }),
            )
          }
        >
          {busy ? "复制中…" : "复制"}
        </button>
      </div>
    </Modal>
  );
}

"use client";

/**
 * 管理端 · 小秘书 · 设置(ADR-086):总开关、每一轮的限额、并发、按套餐覆盖、自定义人设个数。另一个页签是对话记录(审计,ADR-090)。
 * 每一项都有代码里的默认值;库里缺的、不合法的项按默认值走(页面提示哪些项被换成了默认值)。
 * 每一轮开始时把当时的设置抄进运行记录,改动只影响之后发起的轮次。
 */
import { useAdminAssistantSettings, useAdminPatchAssistantSettings, useAdminPlans } from "@actiwave/api/react";
import type { AssistantAdminSettings, AssistantSettings, AssistantSettingsPatch } from "@actiwave/api";
import Link from "next/link";
import { useMemo, useState } from "react";
import { ListShell } from "@/components/list-view";
import { stamp } from "@/lib/usage-format";
import { useRunner } from "../plans/shared";
import { ASSISTANT_TITLE, AssistantTabs } from "./tabs";
import { Tabs } from "@/components/tabs";

type NumberKey = {
  [K in keyof AssistantSettings]: AssistantSettings[K] extends number ? K : never;
}[keyof AssistantSettings];

interface NumberField {
  key: NumberKey;
  label: string;
  hint: string;
  unit?: string;
  /** 金额:界面按元填,存毫元 */
  money?: boolean;
  min: number;
  max: number;
}

const TURN: NumberField[] = [
  { key: "maxSteps", label: "每轮最多调用模型几次", hint: "到了就收尾,创作者可以点「继续本轮」", unit: "次", min: 1, max: 64 },
  { key: "turnCostLimitMilli", label: "每轮费用软上限", hint: "对话和生成合计,按成本;到了停下来问是否继续", unit: "元", money: true, min: 100, max: 1_000_000 },
  { key: "maxOutputTokens", label: "每次调用的输出上限", hint: "预占按它估", unit: "tokens", min: 512, max: 64_000 },
  { key: "repeatErrorLimit", label: "同一个错误连续几次就停", hint: "相同工具、相同参数、相同错误", unit: "次", min: 2, max: 10 },
];
const CONCURRENCY: NumberField[] = [
  { key: "platformConcurrency", label: "全平台同时在跑的轮数", hint: "排不上的排队,界面显示「排队中」", unit: "轮", min: 1, max: 64 },
  { key: "userConcurrency", label: "每个创作者同时在跑的轮数", hint: "同一个对话里总是一句一句来", unit: "轮", min: 1, max: 8 },
];
const CONTEXT: NumberField[] = [
  { key: "fullWorkContextTokens", label: "作品不超过多少时放整份剧本", hint: "超过只放概要,其余靠读取工具", unit: "tokens", min: 2_000, max: 200_000 },
  { key: "compactThresholdTokens", label: "对话累计到多少时压成摘要", hint: "还没做,改了暂时不起作用", unit: "tokens", min: 20_000, max: 1_000_000 },
  { key: "undoRetentionDays", label: "改动可以撤销多少天", hint: "第一期改稿起生效", unit: "天", min: 1, max: 365 },
  { key: "undoKeepPerWork", label: "每部作品保留最近几次改动可撤销", hint: "第一期改稿起生效", unit: "次", min: 1, max: 500 },
];
const PERSONA: NumberField[] = [
  { key: "customPersonaSlots", label: "每位创作者能建几个自定义人设", hint: "在小秘书区的「人设」页新建;调小后已建的不删,只是不能再建", unit: "个", min: 0, max: 10 },
];
const ALL = [...TURN, ...CONCURRENCY, ...CONTEXT, ...PERSONA];

const EFFORT: { value: AssistantSettings["effort"]; label: string }[] = [
  { value: "low", label: "浅" },
  { value: "medium", label: "中" },
  { value: "high", label: "深" },
];

const LABEL: Record<string, string> = {
  enabled: "总开关",
  effort: "思考深度",
  planOverrides: "按套餐覆盖",
  ...Object.fromEntries(ALL.map((f) => [f.key, f.label])),
};

interface Override {
  maxSteps: string;
  cost: string;
  slots: string;
}

const shown = (f: NumberField, v: number) => (f.money ? String(v / 1000) : String(v));
const parse = (f: NumberField, text: string): number | null => {
  if (text.trim() === "") return null;
  const n = Number(text);
  if (!Number.isFinite(n)) return null;
  const v = f.money ? Math.round(n * 1000) : n;
  return Number.isInteger(v) && v >= f.min && v <= f.max ? v : null;
};

export default function AdminAssistantPage() {
  const q = useAdminAssistantSettings();
  return (
    <ListShell
      title={ASSISTANT_TITLE}
      banner={
        <>
          <p className="admin-page-hint">
            小秘书(创作端顶栏右侧的入口)的总开关和每一轮的限额。改动从下一轮起生效,正在跑的轮次按发起时的设置跑完。
          </p>
          <AssistantTabs active="settings" />
        </>
      }
      error={q.error instanceof Error ? q.error.message : null}
      loading={q.isLoading}
      isEmpty={!q.data}
      emptyText="暂无数据"
      pager={null}
    >
      <div className="usage-page">{q.data && <SettingsEditor key={q.data.updatedAt ?? "initial"} data={q.data} />}</div>
    </ListShell>
  );
}

function SettingsEditor({ data }: { data: AssistantAdminSettings }) {
  const patch = useAdminPatchAssistantSettings();
  const plans = useAdminPlans();
  const { busy, error, run } = useRunner();
  const s = data.settings;
  const [enabled, setEnabled] = useState(s.enabled);
  const [effort, setEffort] = useState(s.effort);
  const [text, setText] = useState<Record<string, string>>(() => Object.fromEntries(ALL.map((f) => [f.key, shown(f, s[f.key])])));
  const [overrides, setOverrides] = useState<Record<string, Override>>(() =>
    Object.fromEntries(
      Object.entries(s.planOverrides).map(([id, o]) => [
        id,
        { maxSteps: o.maxSteps ? String(o.maxSteps) : "", cost: o.turnCostLimitMilli ? String(o.turnCostLimitMilli / 1000) : "", slots: o.customPersonaSlots !== undefined ? String(o.customPersonaSlots) : "" },
      ]),
    ),
  );

  const values = Object.fromEntries(ALL.map((f) => [f.key, parse(f, text[f.key] ?? "")])) as Record<NumberKey, number | null>;
  const overrideOut = useMemo(() => {
    const out: AssistantSettings["planOverrides"] = {};
    let ok = true;
    for (const [id, o] of Object.entries(overrides)) {
      const steps = o.maxSteps.trim() === "" ? undefined : Number(o.maxSteps);
      const cost = o.cost.trim() === "" ? undefined : Math.round(Number(o.cost) * 1000);
      const slots = o.slots.trim() === "" ? undefined : Number(o.slots);
      if (steps !== undefined && !(Number.isInteger(steps) && steps >= 1 && steps <= 64)) ok = false;
      if (cost !== undefined && !(Number.isInteger(cost) && cost >= 100 && cost <= 1_000_000)) ok = false;
      if (slots !== undefined && !(Number.isInteger(slots) && slots >= 0 && slots <= 10)) ok = false;
      if (steps !== undefined || cost !== undefined || slots !== undefined) {
        out[id] = {
          ...(steps !== undefined ? { maxSteps: steps } : {}),
          ...(cost !== undefined ? { turnCostLimitMilli: cost } : {}),
          ...(slots !== undefined ? { customPersonaSlots: slots } : {}),
        };
      }
    }
    return ok ? out : null;
  }, [overrides]);
  const valid = ALL.every((f) => values[f.key] !== null) && overrideOut !== null;

  const body: AssistantSettingsPatch = {};
  if (enabled !== s.enabled) body.enabled = enabled;
  if (effort !== s.effort) body.effort = effort;
  for (const f of ALL) if (values[f.key] !== null && values[f.key] !== s[f.key]) body[f.key] = values[f.key]!;
  if (overrideOut && JSON.stringify(overrideOut) !== JSON.stringify(s.planOverrides)) body.planOverrides = overrideOut;
  const dirty = Object.keys(body).length > 0;

  const field = (f: NumberField) => {
    const bad = values[f.key] === null;
    const def = shown(f, data.defaults[f.key]);
    return (
      <label className="ai-field asst-field" key={f.key}>
        <span className="ai-field-label">{f.label}</span>
        <span className="ai-money">
          {f.money && "¥"}
          <input
            value={text[f.key] ?? ""}
            inputMode={f.money ? "decimal" : "numeric"}
            aria-invalid={bad || undefined}
            onChange={(e) => setText((t) => ({ ...t, [f.key]: e.target.value }))}
          />
          {f.unit && f.unit !== "元" && <span className="row-sub">{f.unit}</span>}
        </span>
        <span className={`ai-field-hint${bad ? " asst-bad" : ""}`}>
          {bad ? `填 ${f.money ? `${f.min / 1000}~${f.max / 1000}` : `${f.min}~${f.max}`} 之间的${f.money ? "金额" : "整数"}` : `${f.hint}。默认 ${f.money ? `¥${def}` : def}`}
        </span>
      </label>
    );
  };

  const livePlans = (plans.data?.items ?? []).filter((p) => !p.archivedAt);
  return (
    <div className="asst-admin">
      {data.invalid.length > 0 && (
        <p className="asst-admin-warn" role="status">
          库里这几项不合法,现在按默认值走:{data.invalid.map((k) => LABEL[k] ?? k).join("、")}。保存一次就会写成现在显示的值。
        </p>
      )}
      <section className="usage-card">
        <h2>总开关</h2>
        <div className="ai-switch-row">
          <span className="ai-cell-two">
            <b>{enabled ? "已开放:创作者在作品里能看到小秘书入口" : "已关闭:入口不显示,新的对话和新一轮都不受理"}</b>
            <span className="row-sub">关闭时正在跑的轮次照常跑完。出了问题先关掉它。改了要点下面的「保存」。</span>
          </span>
          <button type="button" role="switch" aria-checked={enabled} aria-label="总开关" className="ai-switch" onClick={() => setEnabled((v) => !v)}>
            <span />
          </button>
        </div>
        <p className={`asst-model${data.model.ready ? "" : " asst-bad"}`}>
          {data.model.ready ? (
            <>
              对话用的模型:<strong>{data.model.name}</strong>(技能「小秘书对话」的模型顺序里第一个能用的;它没收下请求时换下一个)。
            </>
          ) : (
            <>技能「小秘书对话」现在用不了:{data.model.problem}。开放之前先配好模型。</>
          )}{" "}
          <Link href="/admin/llm/skills/assistant.chat">去技能设置</Link>
        </p>
      </section>
      <section className="usage-card">
        <h2>
          每一轮 <span className="usage-card-sub">创作者说一句话,小秘书读作品、调用模型直到答完,算一轮</span>
        </h2>
        <div className="asst-grid">{TURN.map(field)}</div>
        <div className="ai-field">
          <span className="ai-field-label">思考深度</span>
          <Tabs className="ai-seg" label="思考深度" value={effort} onChange={setEffort} items={EFFORT.map((e) => ({ value: e.value, label: e.label }))} />
          <span className="ai-field-hint">渠道支持时传给模型;越深越慢、越贵。默认 {EFFORT.find((e) => e.value === data.defaults.effort)?.label}</span>
        </div>
      </section>
      <section className="usage-card">
        <h2>并发</h2>
        <div className="asst-grid">{CONCURRENCY.map(field)}</div>
      </section>
      <section className="usage-card">
        <h2>
          按套餐覆盖 <span className="usage-card-sub">留空 = 用上面的值</span>
        </h2>
        {livePlans.length ? (
          <table className="admin-table usage-table compact">
            <thead>
              <tr>
                <th>套餐</th>
                <th>每轮最多调用几次</th>
                <th>每轮费用软上限(元)</th>
                <th>自定义人设个数</th>
              </tr>
            </thead>
            <tbody>
              {livePlans.map((p) => {
                const o = overrides[p.id] ?? { maxSteps: "", cost: "", slots: "" };
                const set = (k: keyof Override, v: string) => setOverrides((all) => ({ ...all, [p.id]: { ...o, [k]: v } }));
                return (
                  <tr key={p.id}>
                    <td>
                      <span className="ai-cell-two">
                        <span>{p.name}</span>
                        <span className="row-sub">{p.members} 人</span>
                      </span>
                    </td>
                    <td>
                      <input className="asst-cell-input" value={o.maxSteps} inputMode="numeric" placeholder={shown(TURN[0]!, values.maxSteps ?? s.maxSteps)} aria-label={`${p.name}每轮最多调用几次`} onChange={(e) => set("maxSteps", e.target.value)} />
                    </td>
                    <td>
                      <input className="asst-cell-input" value={o.cost} inputMode="decimal" placeholder={shown(TURN[1]!, values.turnCostLimitMilli ?? s.turnCostLimitMilli)} aria-label={`${p.name}每轮费用软上限`} onChange={(e) => set("cost", e.target.value)} />
                    </td>
                    <td>
                      <input className="asst-cell-input" value={o.slots} inputMode="numeric" placeholder={shown(PERSONA[0]!, values.customPersonaSlots ?? s.customPersonaSlots)} aria-label={`${p.name}自定义人设个数`} onChange={(e) => set("slots", e.target.value)} />
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        ) : (
          <p className="row-sub">{plans.isLoading ? "读取套餐…" : "还没有套餐"}</p>
        )}
        {overrideOut === null && <p className="ai-field-hint asst-bad">次数填 1~64 的整数,金额填 0.1~1000 元,人设个数填 0~10 的整数</p>}
      </section>
      <section className="usage-card">
        <h2>
          作品上下文与撤销 <span className="usage-card-sub">后两项第一期改稿起生效</span>
        </h2>
        <div className="asst-grid">{CONTEXT.map(field)}</div>
      </section>
      <section className="usage-card">
        <h2>
          自定义人设 <span className="usage-card-sub">创作者在小秘书区自己写的人设;可以在上面按套餐另给个数</span>
        </h2>
        <div className="asst-grid">{PERSONA.map(field)}</div>
      </section>
      <div className="graph-panel-actions asst-admin-actions">
        <span className="row-sub">{data.updatedAt ? `上次修改 ${stamp(data.updatedAt)}${data.updatedBy ? ` · ${data.updatedBy.name}` : ""}` : "还没改过,全部是默认值"}</span>
        {error && <span className="form-error">{error}</span>}
        <button type="button" className="graph-btn primary" disabled={busy || !valid || !dirty} onClick={() => run(() => patch.mutateAsync(body))}>
          {busy ? "保存中…" : "保存"}
        </button>
      </div>
    </div>
  );
}

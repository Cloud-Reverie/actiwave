"use client";

/**
 * 管理端 · 技能详情(ADR-083):模型顺序(拖动或方向键调整)、默认模型、创作者能否自选、文本技能的参数、提示词。
 * 「设为默认」不改变顺序;调用时默认模型排第一,其余按列表顺序。模型顺序、默认模型、自选开关和参数由「保存」一起提交;
 * 提示词在侧边面板单独保存。右栏另有「所在的额度池」和最近 7 天的用量(ADR-085,只读)。
 */
import { SKILL_CATEGORY_LABEL, skillLabel, type AiSkillInfo, type AiSkillUpdateInput } from "@actiwave/api";
import { useAdminAiModels, useAdminAiSkills, useAdminAiUpdateSkill } from "@actiwave/api/react";
import { ListShell } from "@/components/list-view";
import { Modal } from "@/components/modal";
import { Select } from "@/components/select";
import { useUnsavedChanges } from "@/lib/unsaved-changes";
import Link from "next/link";
import { useParams } from "next/navigation";
import { useMemo, useState, type DragEvent, type KeyboardEvent } from "react";
import { FORMAT_LABEL, PROMPT_RESET, PromptEditor, promptOverrides } from "../prompt-editor";
import { SkillPoolsCard, SkillRecentCard } from "../pools";

/** 列表里的一个模型(技能已有的来自技能,新加的来自模型页) */
interface OrderModel {
  key: string;
  name: string;
  channelName: string;
  scope: string;
  usable: boolean;
  offline: boolean;
}

const MAX_TOKENS_RANGE = [16, 32000] as const;

const errorText = (err: unknown, fallback: string) => (err instanceof Error ? err.message : fallback);

const configKey = (s: AiSkillInfo) =>
  JSON.stringify([s.models.map((m) => m.key), s.defaultModel, s.creatorChoice, s.allowCreatorLocal, s.params, s.prompt]);

function move<T>(list: T[], from: number, to: number): T[] {
  const next = [...list];
  const [item] = next.splice(from, 1);
  next.splice(to, 0, item!);
  return next;
}

export default function AdminSkillDetailPage() {
  const params = useParams<{ key: string }>();
  const key = typeof params?.key === "string" ? decodeURIComponent(params.key) : "";
  const skills = useAdminAiSkills();
  const skill = skills.data?.items.find((s) => s.key === key) ?? null;

  return (
    <ListShell
      title={skill?.label ?? skillLabel(key)}
      error={skills.error instanceof Error ? skills.error.message : null}
      loading={skills.isLoading}
      isEmpty={!skill}
      emptyText={
        <>
          没有这个技能。<Link href="/admin/llm/skills">返回技能列表</Link>
        </>
      }
      pager={null}
    >
      {/* 配置变了(保存后重新读取)就按新数据重建本地编辑状态;只看配置,渠道冷却这类状态变化不打断编辑 */}
      {skill && <SkillDetail key={configKey(skill)} skill={skill} />}
    </ListShell>
  );
}

function SkillDetail({ skill }: { skill: AiSkillInfo }) {
  const models = useAdminAiModels();
  const update = useAdminAiUpdateSkill();
  const [order, setOrder] = useState<string[]>(() => skill.models.map((m) => m.key));
  const [defaultKey, setDefaultKey] = useState<string | null>(skill.defaultModel);
  const [creatorChoice, setCreatorChoice] = useState(skill.creatorChoice);
  const [allowLocal, setAllowLocal] = useState(skill.allowCreatorLocal);
  const [maxTokensText, setMaxTokensText] = useState(skill.params?.maxTokens != null ? String(skill.params.maxTokens) : "");
  const [temperatureText, setTemperatureText] = useState(skill.params?.temperature != null ? String(skill.params.temperature) : "");
  const [dragging, setDragging] = useState<number | null>(null);
  const [promptOpen, setPromptOpen] = useState(false);
  const [resetOpen, setResetOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [promptError, setPromptError] = useState<string | null>(null);

  const lookup = useMemo(() => {
    const map = new Map<string, OrderModel>();
    for (const m of models.data?.items ?? []) {
      map.set(m.key, { key: m.key, name: m.name, channelName: m.channelName, scope: m.scope, usable: m.usable, offline: m.scope === "offline" });
    }
    for (const m of skill.models) map.set(m.key, m);
    return map;
  }, [models.data, skill.models]);
  const rows = order.map((k) => lookup.get(k)).filter((m): m is OrderModel => !!m);
  const candidates = (models.data?.items ?? []).filter((m) => m.modality === skill.modality && m.known && m.scope !== "offline" && !order.includes(m.key));
  const callOrder = [...rows.filter((m) => m.key === defaultKey), ...rows.filter((m) => m.key !== defaultKey)].filter((m) => !m.offline);

  // 参数:空 = 用代码默认
  const parse = (text: string): number | null | "invalid" => {
    if (text.trim() === "") return null;
    const n = Number(text);
    return Number.isFinite(n) ? n : "invalid";
  };
  const maxTokens = parse(maxTokensText);
  const temperature = parse(temperatureText);
  const paramsInvalid =
    !!skill.params &&
    (maxTokens === "invalid" ||
      temperature === "invalid" ||
      (maxTokens !== null && (!Number.isInteger(maxTokens) || maxTokens < MAX_TOKENS_RANGE[0] || maxTokens > MAX_TOKENS_RANGE[1])) ||
      (temperature !== null && (temperature < 0 || temperature > 2)));

  const orderChanged = order.join("\n") !== skill.models.map((m) => m.key).join("\n") || defaultKey !== skill.defaultModel;
  const paramsChanged = !!skill.params && (maxTokens !== skill.params.maxTokens || temperature !== skill.params.temperature);
  const dirty = orderChanged || creatorChoice !== skill.creatorChoice || allowLocal !== skill.allowCreatorLocal || paramsChanged;
  useUnsavedChanges(dirty);

  const showChoice = skill.creatorPick && !skill.pickWith;
  const overridden = (skill.params ? skill.params.maxTokens !== null || skill.params.temperature !== null : false) || (skill.prompt ? promptOverrides(skill.prompt) > 0 : false);

  const remove = (k: string) => {
    const next = order.filter((x) => x !== k);
    setOrder(next);
    if (defaultKey === k) setDefaultKey(next.find((x) => !lookup.get(x)?.offline) ?? null);
  };
  const add = (k: string) => {
    if (!k) return;
    setOrder((o) => [...o, k]);
    if (!defaultKey) setDefaultKey(k);
  };
  const onDrop = (to: number) => (e: DragEvent) => {
    e.preventDefault();
    if (dragging !== null && dragging !== to) setOrder((o) => move(o, dragging, to));
    setDragging(null);
  };
  const onGripKey = (i: number) => (e: KeyboardEvent) => {
    if (e.key === "ArrowUp" && i > 0) {
      e.preventDefault();
      setOrder((o) => move(o, i, i - 1));
    } else if (e.key === "ArrowDown" && i < order.length - 1) {
      e.preventDefault();
      setOrder((o) => move(o, i, i + 1));
    }
  };

  const save = async () => {
    setError(null);
    const input: AiSkillUpdateInput = {};
    if (orderChanged) {
      input.models = order;
      input.defaultModel = defaultKey;
    }
    if (creatorChoice !== skill.creatorChoice) input.creatorChoice = creatorChoice;
    if (allowLocal !== null && allowLocal !== skill.allowCreatorLocal) input.allowCreatorLocal = allowLocal;
    if (paramsChanged && maxTokens !== "invalid" && temperature !== "invalid") {
      input.maxTokens = maxTokens;
      input.temperature = temperature;
    }
    try {
      await update.mutateAsync({ skill: skill.key, input });
    } catch (err) {
      setError(errorText(err, "保存失败，请重试"));
    }
  };

  const resetDefaults = async () => {
    setError(null);
    const input: AiSkillUpdateInput = {};
    if (skill.params) Object.assign(input, { maxTokens: null, temperature: null });
    if (skill.prompt) input.prompt = PROMPT_RESET;
    try {
      await update.mutateAsync({ skill: skill.key, input });
      setResetOpen(false);
    } catch (err) {
      setError(errorText(err, "恢复失败，请重试"));
      setResetOpen(false);
    }
  };

  const savePrompt = async (prompt: NonNullable<AiSkillUpdateInput["prompt"]>) => {
    setPromptError(null);
    try {
      await update.mutateAsync({ skill: skill.key, input: { prompt } });
      setPromptOpen(false);
    } catch (err) {
      setPromptError(errorText(err, "保存失败，请重试"));
    }
  };

  const busy = update.isPending;

  return (
    <div className="ai-skill-page">
      <div className="ai-skill-head">
        <p className="admin-page-hint">
          <Link href="/admin/llm/skills">技能</Link> / {SKILL_CATEGORY_LABEL[skill.category]} · <span className="mono">{skill.key}</span> · {skill.summary}
          {skill.pending ? `（${skill.pending}）` : ""}
        </p>
        <span className="ai-skill-actions">
          {overridden && (
            <button type="button" className="graph-btn" disabled={busy} onClick={() => setResetOpen(true)}>
              恢复默认配置
            </button>
          )}
          <button type="button" className="graph-btn primary" disabled={busy || !dirty || paramsInvalid} onClick={save}>
            {busy ? "保存中…" : "保存"}
          </button>
        </span>
      </div>
      {error && (
        <p className="form-error" role="alert">
          {error}
        </p>
      )}

      <div className={`ai-skill-grid${skill.prompt ? "" : " single"}`}>
        <div className="ai-skill-col">
          <section className="ai-skill-card">
            <h2>模型</h2>
            <span className="ai-field-label">模型顺序（拖动调整，或选中左侧把手后用上下方向键移动。「设为默认」不改变顺序；调用时默认模型优先，其余按此顺序）</span>
            {rows.length ? (
              <ol className="ai-order">
                {rows.map((m, i) => {
                  const isDefault = m.key === defaultKey;
                  return (
                    <li
                      key={m.key}
                      className={`ai-order-row${dragging === i ? " dragging" : ""}`}
                      onDragOver={(e) => e.preventDefault()}
                      onDrop={onDrop(i)}
                    >
                      <button
                        type="button"
                        className="ai-order-grip"
                        draggable
                        aria-label={`调整「${m.name}」的顺序：拖动，或用上下方向键移动`}
                        onDragStart={(e) => {
                          e.dataTransfer.effectAllowed = "move";
                          setDragging(i);
                        }}
                        onDragEnd={() => setDragging(null)}
                        onKeyDown={onGripKey(i)}
                      >
                        <GripIcon />
                      </button>
                      <span className="ai-order-index">{i + 1}</span>
                      <span className="ai-order-name">
                        <span className={m.offline ? "ai-dim" : undefined}>
                          {m.name}
                          {m.offline ? "（已下线）" : ""}
                          {isDefault && <span className="ai-chip creator ai-order-default">默认</span>}
                          {!m.offline && !m.usable && <span className="ai-status warn ai-inline">渠道暂不可用</span>}
                        </span>
                        <span className="row-sub">
                          {m.channelName}
                          {m.offline
                            ? " · 已下线，调用时跳过"
                            : skill.creatorPick && m.scope === "internal"
                              ? " · 仅限技能内部，创作者不可选"
                              : ""}
                        </span>
                      </span>
                      {!isDefault && !m.offline && (
                        <button type="button" className="graph-btn ai-order-btn" onClick={() => setDefaultKey(m.key)}>
                          设为默认
                        </button>
                      )}
                      <button type="button" className="ai-order-remove" aria-label={`从列表中移除「${m.name}」`} onClick={() => remove(m.key)}>
                        ×
                      </button>
                    </li>
                  );
                })}
              </ol>
            ) : (
              <p className="ai-status warn">还没有模型：这个技能现在无法调用，请添加至少一个模型。</p>
            )}
            {callOrder.length > 0 && (
              <p className="ai-order-call">
                实际调用顺序：
                {callOrder.map((m, i) => (
                  <span key={m.key}>
                    {i > 0 && " → "}
                    {i === 0 ? (
                      <>
                        <b>{m.name}</b>
                        {m.key === defaultKey ? "（默认）" : ""}
                      </>
                    ) : (
                      m.name
                    )}
                  </span>
                ))}
              </p>
            )}
            {rows.length > 0 && !defaultKey && <p className="ai-status warn">请把一个未下线的模型设为默认。</p>}
            <div className="ai-order-add">
              <Select
                value=""
                onChange={add}
                placeholder={candidates.length ? "添加模型" : "没有可添加的模型"}
                disabled={!candidates.length}
                ariaLabel="添加模型"
                options={candidates.map((m) => ({ value: m.key, label: `${m.name} · ${m.channelName}` }))}
              />
            </div>
            <p className="admin-page-hint ai-note">
              受理时优先使用默认模型，再按列表顺序选用第一个可用的模型：未下线、渠道已启用且未冷却、所选额度池允许、余额足够本次预估。调用时若渠道明确未受理请求（无法连接、429、5xx），切换到下一个模型并按实际模型重新计价；渠道已受理则不切换。图片、视频、配音只切换到支持本次参数的模型。创作者指定的模型不切换。创作者的模型选择器中，默认模型同样排在第一。
            </p>
          </section>

          {skill.creatorPick && (
            <section className="ai-skill-card">
              {showChoice ? (
                <div className="ai-switch-row">
                  <span className="ai-cell-two">
                    <b>允许创作者选择</b>
                    <span className="row-sub">关闭后统一使用默认模型，不可用时按顺序切换</span>
                  </span>
                  <button type="button" role="switch" aria-checked={creatorChoice} aria-label="允许创作者选择" className="ai-switch" onClick={() => setCreatorChoice((v) => !v)}>
                    <span />
                  </button>
                </div>
              ) : (
                <p className="row-sub">
                  创作者的模型选择器与「
                  <Link href={`/admin/llm/skills/${encodeURIComponent(skill.pickWith!)}`}>{skillLabel(skill.pickWith!)}</Link>
                  」共用，是否允许创作者选择在该技能中设置。
                </p>
              )}
            </section>
          )}

          {allowLocal !== null && (
            <section className="ai-skill-card">
              <div className="ai-switch-row">
                <span className="ai-cell-two">
                  <b>允许使用创作者的 Codex（本机）</b>
                  <span className="row-sub">模型：{skill.modality === "image" ? "我的 Codex · 图片" : "我的 Codex · 文字"} · 0 点</span>
                </span>
                <button type="button" role="switch" aria-checked={allowLocal} aria-label="允许使用创作者的 Codex" className="ai-switch" onClick={() => setAllowLocal((v) => !v)}>
                  <span />
                </button>
              </div>
              <p className="admin-page-hint ai-note">
                仅对套餐包含「自带模型 · 我电脑上的 Codex」且已连接电脑的创作者生效。不进入上方的模型顺序，也不参与自动切换：创作者的电脑离线时，任务不受理，由创作者决定是否改用平台模型。不扣额度池，不计入平台保险丝。
              </p>
            </section>
          )}

          {skill.params && (
            <section className="ai-skill-card">
              <h2>参数</h2>
              <div className="ai-field-row ai-param-row">
                <label className="ai-field">
                  <span className="ai-field-label">最多输出（token）</span>
                  <input type="number" min={MAX_TOKENS_RANGE[0]} max={MAX_TOKENS_RANGE[1]} step={1} value={maxTokensText} placeholder={String(skill.params.defaultMaxTokens)} onChange={(e) => setMaxTokensText(e.target.value)} />
                </label>
                <label className="ai-field">
                  <span className="ai-field-label">温度</span>
                  <input type="number" min={0} max={2} step={0.1} value={temperatureText} placeholder={String(skill.params.defaultTemperature)} onChange={(e) => setTemperatureText(e.target.value)} />
                </label>
              </div>
              <span className="ai-field-hint">
                留空则使用代码默认（最多输出 {skill.params.defaultMaxTokens}，温度 {skill.params.defaultTemperature}）。
                {paramsInvalid && <span className="form-error"> 最多输出需为 16～32000 的整数，温度需为 0～2。</span>}
              </span>
            </section>
          )}
          {!skill.prompt && (
            <>
              <SkillPoolsCard skill={skill} />
              <SkillRecentCard skill={skill} />
            </>
          )}
        </div>

        {skill.prompt && (
          <div className="ai-skill-col">
            <SkillPoolsCard skill={skill} />
            <SkillRecentCard skill={skill} />
            <section className="ai-skill-card">
              <div className="ai-box-head">
                <h2>
                  提示词 <span className="row-sub">{promptOverrides(skill.prompt) ? `已自定义 ${promptOverrides(skill.prompt)} 项` : "代码默认"}</span>
                </h2>
                <button type="button" className="graph-btn" onClick={() => setPromptOpen(true)}>
                  编辑提示词
                </button>
              </div>
              <dl className="ai-prompt-peek">
                {(skill.prompt.systemless
                  ? [["模板", skill.prompt.userTemplate]]
                  : [
                      ["背景设定", skill.prompt.systemBackground],
                      ["产物描述", skill.prompt.format === "json" && skill.prompt.jsonFields.length ? skill.prompt.jsonFields.map((f) => `${f.name}：${f.desc}`).join("；") : skill.prompt.systemOutput],
                      ["模板", skill.prompt.userTemplate],
                      ["输出格式", FORMAT_LABEL[skill.prompt.format] ?? skill.prompt.format],
                    ]
                ).map(([label, text]) => (
                  <div key={label}>
                    <dt>{label}</dt>
                    <dd>{text || "（空）"}</dd>
                  </div>
                ))}
              </dl>
            </section>
          </div>
        )}
      </div>

      {promptOpen && skill.prompt && (
        <PromptEditor title={skill.label} prompt={skill.prompt} busy={busy} error={promptError} onClose={() => setPromptOpen(false)} onSave={savePrompt} />
      )}
      {resetOpen && (
        <Modal title="恢复默认配置" onClose={() => setResetOpen(false)}>
          <p className="graph-panel-hint">将{[skill.params && "参数", skill.prompt && "提示词"].filter(Boolean).join("和")}恢复为代码默认值。模型顺序、默认模型和「允许创作者选择」保持不变。</p>
          <div className="graph-panel-actions">
            <button type="button" className="graph-btn" onClick={() => setResetOpen(false)}>
              取消
            </button>
            <button type="button" className="graph-btn primary" disabled={busy} onClick={resetDefaults}>
              {busy ? "处理中…" : "恢复默认"}
            </button>
          </div>
        </Modal>
      )}
    </div>
  );
}

function GripIcon() {
  return (
    <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true">
      {[4, 8, 12].flatMap((y) => [6, 10].map((x) => <circle key={`${x}-${y}`} cx={x} cy={y} r="1.2" fill="currentColor" />))}
    </svg>
  );
}

"use client";

/**
 * 小秘书区 · 人设:第一行三位预置人设,第二行自己的自定义人设(名额由后台设置,可按套餐另给);
 * 编辑自定义人设(称呼、头像、性格、人物设定、语言风格,「试一句」看效果);做事侧重(最多 3 项,按选择顺序排优先级)。
 * 人设只影响称呼、性格与说话方式,不改变权限、确认步骤与计费。
 */
import {
  AVATAR_COLOR_CSS,
  AVATAR_COLORS,
  BASELINE_RULES,
  CUSTOM_NAME_MAX,
  CUSTOM_TEMPER_MAX,
  CUSTOM_TEXT_MAX,
  CustomPersonaInputSchema,
  EXCLUSIVE_TRAITS,
  PREVIEW_ASK,
  TEMPER_IDS,
  TEMPER_MAX,
  TEMPERS,
  TRAIT_IDS,
  TRAIT_MAX,
  TRAITS,
  temperTagline,
  type AssistantCustomPersona,
  type AvatarColor,
  type PersonaView,
  type TemperId,
  type TraitId,
} from "@actiwave/api";
import { useAssistantDeletePersona, useAssistantPatchPrefs, useAssistantPersonas, useAssistantPreviewPersona, useAssistantSavePersona } from "@actiwave/api/react";
import { useEffect, useState } from "react";
import { PersonaAvatar } from "@/components/assistant/assistant-parts";
import { points } from "@/lib/usage-format";
import { Head, LoadError } from "../shared";

interface Draft {
  name: string;
  glyph: string;
  color: AvatarColor;
  tempers: TemperId[];
  customTemper: string;
  background: string;
  style: string;
  sample: string;
}
const EMPTY: Draft = { name: "", glyph: "", color: "dream", tempers: [], customTemper: "", background: "", style: "", sample: "" };
const fromRow = (r: AssistantCustomPersona): Draft => ({
  name: r.name,
  glyph: r.glyph,
  color: r.color,
  tempers: [...r.tempers],
  customTemper: r.customTemper,
  background: r.background,
  style: r.style,
  sample: r.sample,
});

/** 以预置人设为底稿:性格和语言风格照着预置的写一份,称呼和头像自己定 */
const BASES: Record<string, { label: string; tempers: TemperId[]; style: string }> = {
  lan: { label: "小澜（沉稳细致）", tempers: ["careful", "steady"], style: "说话平实，汇报时交代清楚改了哪里、哪里没动。" },
  pai: { label: "阿拍（利落爽快）", tempers: ["crisp", "direct", "hearty"], style: "节奏快，先说结果，再补一句关键细节。" },
  mo: { label: "墨墨（讲究字句）", tempers: ["rigorous", "gentle"], style: "措辞讲究，偏书面语，数字用汉字写。" },
};

const chars = (s: string) => [...s].length;

export default function AssistantPersona() {
  const personas = useAssistantPersonas();
  const patch = useAssistantPatchPrefs();
  const [editing, setEditing] = useState<{ id: string | null } | null>(null);
  const data = personas.data;
  const current = data?.current;
  const custom = data?.custom ?? [];
  const free = Math.max(0, (data?.slots ?? 0) - custom.length);
  const use = (id: string) => patch.mutate({ persona: id });
  const editRow = editing?.id ? custom.find((c) => c.id === editing.id) : undefined;

  return (
    <div className="ah-page">
      <Head
        title="人设"
        sub="设定小秘书的形象、性格与说话方式，以及处理作品时的侧重。人设不改变小秘书的权限、改动确认流程与计费；修改即时生效，进行中的对话从下一轮起适用。"
      />
      <LoadError error={personas.error ?? patch.error} />

      <section className="ah-card">
        <h2>
          形象与语气
          <span className="ah-sub">选择一个预设或自定义人设</span>
        </h2>
        <div className="ah-pp-rowlabel">预设</div>
        <div className="ah-pp-grid">
          {(data?.presets ?? []).map((p) => (
            <PersonaCard key={p.id} persona={p} on={current === p.id} busy={patch.isPending} onUse={() => use(p.id)} />
          ))}
        </div>
        <div className="ah-pp-rowlabel">
          自定义{" "}
          <span className="ah-sub">
            {custom.length} / {data?.slots ?? "—"} 个名额
          </span>
        </div>
        <div className="ah-pp-grid">
          {custom.map((c) => (
            <PersonaCard
              key={c.id}
              persona={c.view}
              on={current === c.id}
              busy={patch.isPending}
              editing={editing?.id === c.id}
              onUse={() => use(c.id)}
              onEdit={() => setEditing({ id: c.id })}
            />
          ))}
          {Array.from({ length: free }, (_, i) => (
            <button key={i} type="button" className="ah-pp-card ah-pp-empty" aria-pressed={editing?.id === null && i === 0} onClick={() => setEditing({ id: null })}>
              <span className="ah-pp-plus" aria-hidden>
                +
              </span>
              <strong>新建自定义人设</strong>
              <small>可从预设复制后修改</small>
            </button>
          ))}
        </div>
        <p className="ah-note">
          {free === 0 && custom.length > 0 ? "自定义名额已用完，删除一个后可再新建。" : ""}
          自定义名额由平台设置，后续可能随套餐调整。
        </p>
      </section>

      {editing && (
        <PersonaEditor
          key={editing.id ?? "new"}
          row={editRow}
          onClose={() => setEditing(null)}
          onSaved={(id, wasNew) => {
            setEditing(null);
            if (wasNew) use(id);
          }}
        />
      )}

      <TraitPicker selected={data?.traits ?? []} />
    </div>
  );
}

function PersonaCard({
  persona,
  on,
  busy,
  editing,
  onUse,
  onEdit,
}: {
  persona: PersonaView;
  on: boolean;
  busy: boolean;
  editing?: boolean;
  onUse: () => void;
  onEdit?: () => void;
}) {
  return (
    <div className={`ah-pp-card${on ? " on" : ""}${editing ? " editing" : ""}`}>
      <div className="ah-pp-top">
        <PersonaAvatar persona={persona} size={40} />
        <div>
          <div className="ah-persona-name">
            {persona.name} {persona.custom ? <span className="ah-pp-badge">自定义</span> : <span className="ah-latin">{persona.latin}</span>}
          </div>
          <div className="ah-persona-tag">{persona.tagline}</div>
        </div>
      </div>
      <p className="ah-pp-sample">{persona.sample ? `「${persona.sample}」` : "尚未试说。在编辑中点「试一句」可生成一条示例。"}</p>
      <div className="ah-pp-actions">
        <button type="button" className={`btn btn-sm ${on ? "btn-secondary" : "btn-ghost"}`} aria-pressed={on} disabled={busy} onClick={() => !on && onUse()}>
          {on ? "使用中" : "使用"}
        </button>
        {onEdit && (
          <button type="button" className="btn btn-ghost btn-sm" aria-pressed={!!editing} onClick={onEdit}>
            {editing ? "编辑中" : "编辑"}
          </button>
        )}
      </div>
    </div>
  );
}

function PersonaEditor({ row, onClose, onSaved }: { row: AssistantCustomPersona | undefined; onClose: () => void; onSaved: (id: string, wasNew: boolean) => void }) {
  const [d, setD] = useState<Draft>(() => (row ? fromRow(row) : EMPTY));
  const set = <K extends keyof Draft>(k: K, v: Draft[K]) => setD((old) => ({ ...old, [k]: v }));
  const save = useAssistantSavePersona();
  const remove = useAssistantDeletePersona();
  const preview = useAssistantPreviewPersona();
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [spent, setSpent] = useState<number | null>(null);
  // 头像字没填时用称呼的第一个字
  const glyph = d.glyph || [...d.name.trim()][0] || "";
  const body = { name: d.name, glyph, color: d.color, tempers: d.tempers, customTemper: d.customTemper.trim(), background: d.background, style: d.style };
  const parsed = CustomPersonaInputSchema.safeParse(body);
  const problem = parsed.success ? null : (parsed.error.issues[0]?.message ?? "内容不完整");
  const temperCount = d.tempers.length + (d.customTemper.trim() ? 1 : 0);
  const toggleTemper = (id: TemperId) =>
    set("tempers", d.tempers.includes(id) ? d.tempers.filter((x) => x !== id) : temperCount < TEMPER_MAX ? [...d.tempers, id] : d.tempers);
  // 内容改了,上次试说的示例就不算数了
  const [sampleFor, setSampleFor] = useState(() => JSON.stringify(body));
  const stale = d.sample !== "" && sampleFor !== JSON.stringify(body);
  useEffect(() => setConfirmDelete(false), [row?.id]);
  const view: PersonaView = { id: row?.id ?? "new", name: d.name || "未命名", latin: null, glyph: glyph || "?", color: AVATAR_COLOR_CSS[d.color], tagline: temperTagline(d), sample: d.sample, custom: true };
  const busy = save.isPending || remove.isPending;

  return (
    <section className="ah-card">
      <h2>
        {row ? `编辑自定义人设 · ${row.name}` : "新建自定义人设"}
        <span className="ah-sub">仅影响称呼、性格与说话方式</span>
        <span className="ah-select ah-push">
          <select
            aria-label="以预设为底稿"
            value=""
            onChange={(e) => {
              const base = BASES[e.target.value];
              if (base) setD((old) => ({ ...old, tempers: base.tempers, customTemper: "", style: base.style }));
            }}
          >
            <option value="">以预设为底稿</option>
            {Object.entries(BASES).map(([id, b]) => (
              <option key={id} value={id}>
                {b.label}
              </option>
            ))}
          </select>
        </span>
      </h2>
      <div className="ah-pp-cols">
        <div className="ah-pp-form">
          <div className="ah-pp-row">
            <div className="ah-pp-field">
              <span className="ah-pp-label">称呼</span>
              <span className="ah-pp-input">
                <input value={d.name} maxLength={CUSTOM_NAME_MAX * 2} placeholder="例如：阿灵" aria-label="称呼" onChange={(e) => set("name", e.target.value)} />
                <em className={chars(d.name.trim()) > CUSTOM_NAME_MAX ? "ah-over" : undefined}>
                  {chars(d.name.trim())} / {CUSTOM_NAME_MAX}
                </em>
              </span>
            </div>
            <div className="ah-pp-field">
              <span className="ah-pp-label">头像</span>
              <span className="ah-pp-avatar-row">
                <span className="ah-pp-input ah-pp-glyph">
                  <input value={d.glyph} placeholder={[...d.name.trim()][0] ?? "字"} aria-label="头像上的字" onChange={(e) => set("glyph", [...e.target.value.trim()].slice(-1).join(""))} />
                </span>
                {AVATAR_COLORS.map((c) => (
                  <button
                    key={c}
                    type="button"
                    className={`ah-pp-swatch${d.color === c ? " on" : ""}`}
                    style={{ background: AVATAR_COLOR_CSS[c] }}
                    aria-label={`头像颜色 ${AVATAR_COLORS.indexOf(c) + 1}`}
                    aria-pressed={d.color === c}
                    onClick={() => set("color", c)}
                  />
                ))}
              </span>
            </div>
          </div>
          <div className="ah-pp-field">
            <span className="ah-pp-label">
              性格
              <span className="ah-pp-hint">点选，最多 {TEMPER_MAX} 个，其中可有 1 个自定义；同时作为人设卡片上的简介</span>
              <em className="ah-pp-count">
                {temperCount} / {TEMPER_MAX}
              </em>
            </span>
            <span className="ah-pp-chips">
              {TEMPER_IDS.map((id) => {
                const sel = d.tempers.includes(id);
                const full = !sel && temperCount >= TEMPER_MAX;
                return (
                  <button key={id} type="button" className={`ah-pp-chip${sel ? " on" : ""}`} aria-pressed={sel} aria-disabled={full || undefined} onClick={() => toggleTemper(id)}>
                    {sel && (
                      <span className="ah-pp-chip-mark" aria-hidden>
                        ✓
                      </span>
                    )}
                    <span className="ah-pp-chip-text">{TEMPERS[id].name}</span>
                  </button>
                );
              })}
              <span className={`ah-pp-chip custom${d.customTemper.trim() ? " on" : ""}`}>
                <input
                  value={d.customTemper}
                  placeholder="自定义一个词"
                  aria-label="自定义性格"
                  disabled={!d.customTemper && temperCount >= TEMPER_MAX}
                  onChange={(e) => set("customTemper", e.target.value.replace(/\s/g, "").slice(0, CUSTOM_TEMPER_MAX * 2))}
                />
                {d.customTemper && (
                  <button type="button" className="ah-pp-chip-x" aria-label="移除自定义性格" onClick={() => set("customTemper", "")}>
                    ×
                  </button>
                )}
              </span>
            </span>
          </div>
          <TextField label="人物设定" hint="小秘书是谁、有什么经历、熟悉哪些题材" value={d.background} onChange={(v) => set("background", v)} />
          <TextField label="语言风格" hint="怎么称呼你、句子长短、用不用表情" value={d.style} onChange={(v) => set("style", v)} />
        </div>
        <div className="ah-pp-preview">
          <div className="ah-pp-preview-head">
            <strong>预览</strong>
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              disabled={preview.isPending || !!problem}
              onClick={() =>
                preview.mutate(body, {
                  onSuccess: (r) => {
                    set("sample", r.reply);
                    setSampleFor(JSON.stringify(body));
                    setSpent(r.chatMpt);
                  },
                })
              }
            >
              {preview.isPending ? "生成中…" : "试一句"}
            </button>
          </div>
          <div className="ah-chat">
            <div className="ah-bubble me">{PREVIEW_ASK}</div>
            <div className="ah-pp-her">
              <PersonaAvatar persona={view} size={26} />
              <div className={`ah-bubble her${d.sample ? "" : " empty"}`}>{d.sample || "点「试一句」，按当前内容生成一条示例回复。"}</div>
            </div>
          </div>
          {preview.error ? (
            <LoadError error={preview.error} />
          ) : (
            <p className="ah-note ah-flat">
              {stale
                ? "内容已修改，示例为修改前生成的，可再试一句。"
                : spent !== null
                  ? `本次消耗 ${points(spent)}，从秘书池扣除。保存后示例显示在人设卡片上。`
                  : "「试一句」按当前内容生成一条示例回复，约消耗 0.1 点，从秘书池扣除。"}
            </p>
          )}
        </div>
      </div>
      <div className="ah-edit-foot">
        <span className={problem ? "form-error" : "ah-faint"}>{problem ?? "内容需遵守平台规范。自定义人设不能更改小秘书的权限与确认步骤。"}</span>
        <LoadError error={save.error ?? remove.error} />
        {row &&
          (confirmDelete ? (
            <>
              <span className="ah-faint">删除后不可恢复{"，"}正在使用时将换回默认人设。</span>
              <button type="button" className="btn btn-ghost btn-sm ah-danger" disabled={busy} onClick={() => remove.mutate(row.id, { onSuccess: onClose })}>
                确认删除
              </button>
            </>
          ) : (
            <button type="button" className="btn btn-ghost btn-sm ah-danger" disabled={busy} onClick={() => setConfirmDelete(true)}>
              删除
            </button>
          ))}
        <button type="button" className="btn btn-ghost btn-sm" disabled={busy} onClick={onClose}>
          取消
        </button>
        <button
          type="button"
          className="btn btn-primary btn-sm"
          disabled={busy || !!problem}
          onClick={() => save.mutate({ id: row?.id ?? null, body: { ...body, sample: stale ? "" : d.sample } }, { onSuccess: (saved) => onSaved(saved.id, !row) })}
        >
          {save.isPending ? "保存中…" : row ? "保存" : "保存并使用"}
        </button>
      </div>
    </section>
  );
}

function TextField({ label, hint, value, onChange }: { label: string; hint: string; value: string; onChange: (v: string) => void }) {
  const n = chars(value.trim());
  return (
    <div className="ah-pp-field">
      <span className="ah-pp-label">
        {label}
        <span className="ah-pp-opt">选填</span>
        <span className="ah-pp-hint">{hint}</span>
      </span>
      <span className="ah-pp-input ah-pp-area">
        <textarea value={value} rows={3} aria-label={label} onChange={(e) => onChange(e.target.value)} />
        <em className={n > CUSTOM_TEXT_MAX ? "ah-over" : undefined}>
          {n} / {CUSTOM_TEXT_MAX}
        </em>
      </span>
    </div>
  );
}

function TraitPicker({ selected }: { selected: TraitId[] }) {
  const patch = useAssistantPatchPrefs();
  const [traits, setTraits] = useState<TraitId[]>(selected);
  useEffect(() => setTraits(selected), [selected]);
  const toggle = (id: TraitId) => {
    const other = EXCLUSIVE_TRAITS[id];
    const next = traits.includes(id) ? traits.filter((x) => x !== id) : traits.length < TRAIT_MAX && !(other && traits.includes(other)) ? [...traits, id] : null;
    if (!next) return;
    setTraits(next);
    patch.mutate({ traits: next }, { onError: () => setTraits(selected) });
  };
  return (
    <section className="ah-card">
      <h2>
        做事侧重
        <span className="ah-sub">
          最多选 {TRAIT_MAX} 项 · 已选 {traits.length} 项 · 按选择顺序排优先级
        </span>
      </h2>
      <div className="ah-baseline">
        <span className="ah-baseline-label">始终遵守</span>
        {BASELINE_RULES.map((b) => (
          <span key={b.name} className="ah-baseline-item">
            <span className="ah-baseline-check" aria-hidden>
              ✓
            </span>
            <strong>{b.name}</strong>
            <small>{b.desc}</small>
          </span>
        ))}
        <span className="ah-faint">基本要求，无需选择</span>
      </div>
      <p className="ah-note ah-flat">
        在此之外，可再选最多 {TRAIT_MAX} 项侧重，小秘书在提出方案和修改作品时会优先考虑；几项要求冲突时，以序号靠前的为准。取消后重新选择即可调整顺序。对所有作品生效。
      </p>
      <LoadError error={patch.error} />
      <div className="ah-trait-grid">
        {TRAIT_IDS.map((id) => {
          const t = TRAITS[id];
          const rank = traits.indexOf(id) + 1;
          const sel = rank > 0;
          const other = EXCLUSIVE_TRAITS[id];
          const blocked = !!other && traits.includes(other);
          const full = !sel && !blocked && traits.length >= TRAIT_MAX;
          return (
            <button
              key={id}
              type="button"
              className={`ah-trait${sel ? " on" : ""}${blocked ? " blocked" : ""}`}
              aria-pressed={sel}
              aria-disabled={blocked || full || undefined}
              onClick={() => toggle(id)}
            >
              <span className="ah-trait-check" aria-hidden>
                {sel ? rank : ""}
              </span>
              <span>
                <strong>
                  {t.name}
                  {other && <span className="ah-trait-pair">与「{TRAITS[other].name}」二选一</span>}
                </strong>
                <small>{t.desc}</small>
              </span>
            </button>
          );
        })}
      </div>
    </section>
  );
}

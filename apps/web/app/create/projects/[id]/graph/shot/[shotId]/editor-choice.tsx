"use client";

/**
 * 选择编辑器(三栏宽 1200,方案「各节点的编辑器」):
 * - 主体:玩家看到的弹卡预览,跟着中栏的改动实时变;改译文时显示译文;
 * - 低频:弹出时机(看连线)、待机画面片段、锁定选项怎么显示;
 * - 高频:弹卡叙述;2～4 个选项(文案、去向、效果、出现条件、问询)与「加选项」。
 * 去向是画布上的连线:这里只显示,点一下跳过去;空着时在右栏「接入」挑一镜,或在画布上连线。
 */
import { ChoiceOption, l10nKey, l10nPrefix, type ChoiceCard } from "@actiwave/dsl";
import { deleteOp, insertOp, setOp, type OpTarget } from "@actiwave/canvas-model";
import { Select } from "@/components/select";
import { shownText, unitsUnder } from "@/lib/localization";
import { conditionText, effectText } from "../../chapter-view";
import { ConditionEditor } from "../../condition-editor";
import { ChoiceIdleEditor } from "./choice-idle-editor";
import { EffectListEditor } from "./shot-fields";
import { Columns, Field, LowList, Section, TextBox, TranslationSection, conflictOf, setField, useEditorEnv, type LowRow } from "./editor-kit";

const NUMBERS = ["一", "二", "三", "四"];

/** 新选项的 id(EntityId:小写字母开头) */
export function freshOptionId(): string {
  const bytes = new Uint8Array(4);
  crypto.getRandomValues(bytes);
  return `opt_${Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("")}`;
}

export function ChoiceEditor({ choiceId }: { choiceId: string }) {
  const env = useEditorEnv();
  const card = env.shot.choices.find((c) => c.id === choiceId);
  if (!card) return <Columns body={<p className="shc-hint-text">这张选择卡已经不在了。</p>} />;
  const t: OpTarget = { kind: "choice", choice: choiceId };
  const anchorIndex = env.shot.beats.findIndex((b) => b.id === card.anchorBeat);
  const units = env.desk?.view ? unitsUnder(env.desk.view.units, l10nPrefix.choice(env.shot.id, choiceId)) : [];
  const conditional = card.options.filter((o) => o.condition);
  const clips = card.idle?.clips.length ?? 0;
  const whole = env.issues.filter((i) => i.field === undefined);

  const low: LowRow[] = [
    { key: "anchor", label: "弹出时机", value: anchorIndex >= 0 ? `第 ${anchorIndex + 1} 拍播完` : "接的拍不在了" },
    {
      key: "idle",
      label: "待机画面",
      value: clips ? `${clips} 段` : "停在最后一帧",
      conflict: conflictOf(env.conflicts, t, "idle") !== undefined,
      editor: (
        <Field label="待机画面" target={t} field="idle">
          <ChoiceIdleEditor
            projectId={env.projectId}
            shotId={env.shot.id}
            beats={env.shot.beats}
            anchorBeat={card.anchorBeat}
            value={card.idle}
            onChange={(idle) => setField(env, t, "idle", idle)}
          />
        </Field>
      ),
    },
    {
      key: "locked",
      label: "锁定选项",
      value: conditional.length ? `${conditional.length} 个选项带条件` : "没有带条件的选项",
      editor: conditional.length ? <LockedDisplayEditor card={card} /> : undefined,
    },
  ];

  return (
    <Columns
      body={<ChoicePreview card={card} />}
      low={<LowList rows={low} />}
      translation={env.desk ? <TranslationSection units={units} /> : undefined}
      mid={
        <>
          {whole.map((i, n) => (
            <p key={n} className={`shc-issue ${i.level}`}>
              {i.message}
            </p>
          ))}
          <Field label="弹卡叙述" target={t} field="narration">
            <TextBox value={card.narration} multiline rows={2} maxLength={2000} placeholder="如：雨夜巷口，你握紧了手中的信封……" onCommit={(v) => setField(env, t, "narration", v)} />
          </Field>
          <Section title={`选项（2～4 个）`}>
            <ol className="shc-m-options">
              {card.options.map((o, i) => (
                <OptionCard key={o.id} card={card} option={o} index={i} />
              ))}
            </ol>
            {!env.viewOnly && (
              <div className="shc-row-actions">
                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  disabled={card.options.length >= 4}
                  onClick={() =>
                    env.change((view) => [
                      insertOp(view, { kind: "options", choice: card.id }, ChoiceOption.parse({ id: freshOptionId(), label: `选项${NUMBERS[card.options.length] ?? card.options.length + 1}` })),
                    ])
                  }
                >
                  ＋ 加选项
                </button>
              </div>
            )}
          </Section>
        </>
      }
    />
  );
}

/** 玩家看到的弹卡:叙述加选项按钮;带条件的标「有条件」,问询的标「问询」 */
function ChoicePreview({ card }: { card: ChoiceCard }) {
  const env = useEditorEnv();
  const tr = (key: string, source: string) => (env.desk ? shownText(env.desk.unitOf.get(key), source).text : source);
  return (
    <div className="shc-choice-preview" aria-label="弹卡预览">
      {card.narration.trim() && <p className="shc-choice-narr">{tr(l10nKey.choiceNarration(env.shot.id, card.id), card.narration)}</p>}
      {card.options.map((o) => (
        <span key={o.id} className={`shc-choice-opt${o.condition ? " cond" : ""}`}>
          {tr(l10nKey.optionLabel(env.shot.id, card.id, o.id), o.label)}
          {o.revisit && <em> · 问询</em>}
          {o.condition && <em> · 有条件</em>}
        </span>
      ))}
    </div>
  );
}

function OptionCard({ card, option, index }: { card: ChoiceCard; option: ChoiceOption; index: number }) {
  const env = useEditorEnv();
  const t: OpTarget = { kind: "option", choice: card.id, option: option.id };
  const issues = env.issues.filter((i) => i.field === `options.${option.id}`);
  const gotoTitle = option.goto ? (env.shots.find((s) => s.id === option.goto)?.title?.trim() || option.goto) : null;
  return (
    <li className="shc-m-option">
      <div className="shc-m-option-head">
        <span className="shc-m-option-no">{index + 1}</span>
        <Field label="选项文案" target={t} field="label">
          <TextBox
            value={option.label}
            maxLength={200}
            placeholder={`选项 ${index + 1} 文案（游戏内按钮）`}
            onCommit={(v) => (v.trim() ? setField(env, t, "label", v) : "选项文案不能空着")}
          />
        </Field>
        {!env.viewOnly && (
          <button
            type="button"
            className="shc-icon-btn"
            aria-label="删除这个选项"
            disabled={card.options.length <= 2}
            title={card.options.length <= 2 ? "一张选择卡至少要有两个选项" : undefined}
            onClick={() => env.change((view) => [deleteOp(view, { kind: "options", choice: card.id }, option.id)])}
          >
            ✕
          </button>
        )}
      </div>
      {issues.map((i, n) => (
        <p key={n} className={`shc-issue ${i.level}`}>
          {i.message}
        </p>
      ))}
      <div className="shc-m-option-goto">
        <span className="shc-field-label">{option.revisit ? "问询时跳去" : "去向"}</span>
        {gotoTitle ? (
          <button type="button" className="shc-link-btn" onClick={() => env.open({ kind: "shot", id: option.goto! })}>
            {gotoTitle} ›
          </button>
        ) : (
          <span className="shc-hint-text">{option.revisit ? "不跳转，效果生效后回到这张卡" : "顺序继续"}{env.viewOnly ? "" : "（在右边「接入」或画布上连线）"}</span>
        )}
      </div>
      {env.viewOnly ? (
        <OptionFacts option={option} />
      ) : (
        <>
          <label className="shc-check">
            <input type="checkbox" checked={Boolean(option.revisit)} onChange={(e) => setField(env, t, "revisit", e.target.checked || undefined)} />
            问询：问完回到这张卡（问过的不再显示）
          </label>
          <Field label="效果" target={t} field="effects">
            <EffectListEditor effects={option.effects} variables={env.variables} entityName={env.entityName} onChange={(effects) => setField(env, t, "effects", effects)} />
          </Field>
          <Field label="出现条件" target={t} field="condition">
            <ConditionEditor
              value={option.condition}
              variables={env.variables}
              entityName={env.entityName}
              addPlaceholder="选择变量，满足时才可选…"
              removeTitle="移除条件（总是可选）"
              onChange={(condition) =>
                env.change(
                  (view) =>
                    condition
                      ? [setOp(view, t, "condition", condition)]
                      : [setOp(view, t, "condition", undefined), setOp(view, t, "lockedDisplay", undefined), setOp(view, t, "lockedHint", undefined)],
                  `option:${card.id}/${option.id}/condition`,
                )
              }
            />
          </Field>
        </>
      )}
    </li>
  );
}

/** 手机上只看:问询、效果、出现条件写成文字,没有的不列 */
function OptionFacts({ option }: { option: ChoiceOption }) {
  const env = useEditorEnv();
  return (
    <>
      {option.revisit && <p className="shc-hint-text">问询：问完回到这张卡（问过的不再显示）</p>}
      {option.effects.length > 0 && (
        <Field label="效果" field="effects">
          <p className="shc-view-text">{option.effects.map((e) => effectText(e, env.entityName)).join("\n")}</p>
        </Field>
      )}
      {option.condition && (
        <Field label="出现条件" field="condition">
          <p className="shc-view-text">{conditionText(option.condition, env.entityName)}</p>
        </Field>
      )}
    </>
  );
}

/** 带条件的选项在条件不满足时置灰还是隐藏;置灰时的提示 */
function LockedDisplayEditor({ card }: { card: ChoiceCard }) {
  const env = useEditorEnv();
  return (
    <>
      {card.options
        .filter((o) => o.condition)
        .map((o) => {
          const t: OpTarget = { kind: "option", choice: card.id, option: o.id };
          const mode = o.lockedDisplay ?? "disable";
          return (
            <Field key={o.id} label={`「${o.label}」`} target={t} field="lockedDisplay">
              <Select<"disable" | "hide">
                value={mode}
                ariaLabel="不满足条件时"
                onChange={(v) =>
                  env.change((view) => [setOp(view, t, "lockedDisplay", v === "disable" ? undefined : v), ...(v === "hide" ? [setOp(view, t, "lockedHint", undefined)] : [])])
                }
                options={[
                  { value: "disable", label: "不满足时置灰" },
                  { value: "hide", label: "不满足时隐藏" },
                ]}
              />
              {mode === "disable" && (
                <TextBox value={o.lockedHint ?? ""} maxLength={60} placeholder="置灰提示（缺省「条件未满足」）" onCommit={(v) => setField(env, t, "lockedHint", v.trim() ? v : undefined)} />
              )}
            </Field>
          );
        })}
    </>
  );
}

"use client";

/**
 * 设定条目的文字(ADR-098):在页面上直接改,停手就存。
 * 电脑版排成右边一栏(EntityText);手机版点一行弹出其中一个(phone 用 DraftInput、ProfileBox、VoiceBox、PlayerFields)。
 */
import { useId, type ReactNode } from "react";
import type { CodexEntityInfo } from "@actiwave/api";
import { ENTITY_FACT_FIELDS } from "@actiwave/dsl";
import { AutoTextarea } from "@/components/auto-textarea";
import { ConflictChoice } from "@/components/editor-modal/parts";
import { MoreMenu, type MenuItem } from "@/components/editor-modal/shell";
import { IconCheck, IconChevronDown, IconSparkle } from "@/components/icons";
import { VoicePicker } from "@/components/voice-picker";
import type { EntityDraft } from "@/lib/entity-draft";
import { shownField, textField } from "@/lib/entity-fields";
import { playerDraftError, playerSummary, type PlayerDraft } from "@/lib/entity-player";
import { TYPE_LABEL, type EntityType } from "@/lib/entity-look";
import { CodexPlayerFields } from "./codex-player";
import type { CodexDesk } from "./use-codex-desk";
import { useDraft } from "./use-entity-drafts";

/** 单行、多行的字数上限和提示;人物的身份年龄、场景的位置类型在 ENTITY_FACT_FIELDS */
export const LOOK_FIELD = {
  field: "visualPrompt",
  label: "外观描述",
  hint: "出图时照着它画",
  max: 2000,
  placeholder: {
    character: "只写看得见的：年龄、发型、脸型、衣着、配饰。例：三十出头，黑色短须，深蓝立领制服",
    scene: "只写看得见的：空间、陈设、材质、光线。例：狭长铁甲走廊，铆钉舷窗，冷白顶灯",
    item: "只写看得见的：形状、材质、颜色、细节",
    custom: "只写看得见的：形状、材质、颜色、细节",
  } satisfies Record<EntityType, string>,
} as const;
export const PROFILE_FIELD = {
  field: "profile",
  label: "简介",
  hint: "写给自己和 AI 看",
  max: 20_000,
  placeholder: {
    character: "这个人的经历、性格和说话的口吻",
    scene: "这个地方的布局、光线和氛围，发生过什么",
    item: "它的来历和用处",
    custom: "写清楚它是什么、和故事有什么关系",
  } satisfies Record<EntityType, string>,
} as const;

/** 存没存上;存不上时可以点一下再试 */
export function SaveMark({ draft, className }: { draft: EntityDraft; className?: string }) {
  useDraft(draft);
  const cls = `cast-save${className ? ` ${className}` : ""}`;
  if (draft.status === "failed")
    return (
      <button type="button" className={`${cls} bad`} title={draft.error ?? undefined} onClick={() => void draft.flush()}>
        没存上，再试一次
      </button>
    );
  if (draft.status === "saving") return <span className={cls}>保存中…</span>;
  if (draft.status === "pending") return <span className={cls}>还没存</span>;
  if (draft.conflicts.length > 0) return <span className={`${cls} bad`}>有 {draft.conflicts.length} 处要你选</span>;
  if (draft.dirty) return <span className={`${cls} bad`}>有一处还不能存</span>;
  return (
    <span className={`${cls} ok`}>
      <IconCheck size={14} /> 已保存
    </span>
  );
}

/** 两边都改过时换成选择框,否则是原来的输入框 */
export function OrConflict({ draft, field, label, children }: { draft: EntityDraft; field: string; label: string; children: ReactNode }) {
  const clash = draft.conflictOf(field);
  if (!clash) return <>{children}</>;
  return <ConflictChoice label={label} mine={shownField(field, clash.mine)} theirs={shownField(field, clash.theirs)} onMine={() => draft.keepMine(field)} onTheirs={() => draft.takeTheirs(field)} />;
}

export function DraftInput({
  draft, field, id, label, max, placeholder, multiline, rows = 2, shown, autoFocus,
}: {
  draft: EntityDraft;
  field: string;
  id?: string;
  /** 没有看得见的标签时的读屏名 */
  label?: string;
  max: number;
  placeholder?: string;
  multiline?: boolean;
  rows?: number;
  /** 只显示这段,不能改(AI 正在写) */
  shown?: string;
  autoFocus?: boolean;
}) {
  const problem = draft.problem(field);
  const common = {
    id,
    "aria-label": label,
    value: shown ?? String(draft.value(field) ?? ""),
    maxLength: max,
    placeholder,
    readOnly: shown !== undefined,
    autoFocus,
    "aria-invalid": problem !== null || undefined,
    onChange: (e: { target: { value: string } }) => draft.set(field, e.target.value),
    onBlur: () => {
      draft.revert(field);
      void draft.flush();
    },
  };
  return (
    <>
      {multiline ? <AutoTextarea rows={rows} {...common} /> : <input type="text" {...common} />}
      {problem && <span className="cast-problem">{problem}</span>}
    </>
  );
}

function Labeled({ label, hint, aside, className, children }: { label: string; hint?: string; aside?: ReactNode; className?: string; children: (id: string) => ReactNode }) {
  const id = useId();
  return (
    <div className={`cast-field${className ? ` ${className}` : ""}`}>
      <div className="cast-field-head">
        <label htmlFor={id}>{label}</label>
        {hint && <span>{hint}</span>}
        {aside}
      </div>
      {children(id)}
    </div>
  );
}

export interface FieldSpec {
  field: string;
  label: string;
  max: number;
  placeholder: string;
}
/** 身份、年龄、性格、经典台词 / 位置、类型、设计关键词 */
export const factSpecs = (type: EntityType): Array<FieldSpec & { key: string }> =>
  ENTITY_FACT_FIELDS[type].map((f) => ({ key: f.key, field: textField(f.key), label: f.label, max: f.max, placeholder: f.placeholder }));

/** AI 扩写:没在写时是「AI 扩写」,在写时是「停下」 */
export function ExpandButton({ desk, entity }: { desk: CodexDesk; entity: CodexEntityInfo }) {
  const writing = desk.expanding(entity) !== undefined;
  return (
    <button type="button" className="cast-link" title={writing ? undefined : "AI 按上面填的和现在的简介扩写一段，写好可以撤销"} onClick={() => (writing ? desk.stopExpanding(entity) : desk.expand(entity))}>
      {writing ? (
        "停下"
      ) : (
        <>
          <IconSparkle size={13} /> AI 扩写
        </>
      )}
    </button>
  );
}

export function VoiceBox({ desk, draft }: { desk: CodexDesk; draft: EntityDraft }) {
  return (
    <OrConflict draft={draft} field="voice" label="配音音色">
      <VoicePicker projectId={desk.projectId} value={draft.value("voice") as string | null} onChange={(v) => draft.set("voice", v)} />
    </OrConflict>
  );
}

export function PlayerFields({ desk, entity, draft }: { desk: CodexDesk; entity: CodexEntityInfo; draft: EntityDraft }) {
  const player = draft.value("player") as PlayerDraft;
  const problem = playerDraftError(player);
  return (
    <OrConflict draft={draft} field="player" label="玩家在图鉴里看到的">
      <CodexPlayerFields projectId={desk.projectId} value={player} onChange={(v) => draft.set("player", v)} type={entity.type} self={entity.slug} entities={desk.entities} />
      {problem && <span className="cast-problem">{problem}</span>}
    </OrConflict>
  );
}

/** 电脑版右边一栏:名字、短的几项、外观、简介、图鉴 */
export function EntityText({ desk, entity, menu, children }: { desk: CodexDesk; entity: CodexEntityInfo; menu: MenuItem[]; children?: ReactNode }) {
  const draft = useDraft(desk.draftOf(entity));
  const { type } = entity;
  const facts = factSpecs(type);
  const spec = (key: string) => facts.find((f) => f.key === key)!;
  const line = (f: FieldSpec) => (
    <Labeled key={f.field} label={f.label}>
      {(id) => (
        <OrConflict draft={draft} field={f.field} label={f.label}>
          <DraftInput draft={draft} field={f.field} id={id} max={f.max} placeholder={f.placeholder} />
        </OrConflict>
      )}
    </Labeled>
  );
  const writing = desk.expanding(entity);
  return (
    <div className="cast-text">
      <div className="cast-name">
        <OrConflict draft={draft} field="name" label="名字">
          <div>
            <DraftInput draft={draft} field="name" label={`${TYPE_LABEL[type]}的名字`} max={100} placeholder="名字" />
          </div>
        </OrConflict>
        <SaveMark draft={draft} />
        <MoreMenu items={menu} label={`${entity.name}：复制、删除`} className="cast-more" />
      </div>
      {type === "character" ? (
        <>
          <div className="cast-pair">
            {line(spec("identity"))}
            {line(spec("age"))}
          </div>
          <div className="cast-pair">
            {line(spec("personality"))}
            <div className="cast-field">
              <div className="cast-field-head">
                <span className="cast-field-name">配音音色</span>
              </div>
              <VoiceBox desk={desk} draft={draft} />
            </div>
          </div>
          {line(spec("quote"))}
        </>
      ) : type === "scene" ? (
        <>
          <div className="cast-pair">
            {line(spec("location"))}
            {line(spec("kind"))}
          </div>
          {line(spec("keywords"))}
        </>
      ) : (
        facts.map(line)
      )}
      <Labeled label={LOOK_FIELD.label} hint={LOOK_FIELD.hint}>
        {(id) => (
          <OrConflict draft={draft} field={LOOK_FIELD.field} label={LOOK_FIELD.label}>
            <DraftInput draft={draft} field={LOOK_FIELD.field} id={id} multiline rows={2} max={LOOK_FIELD.max} placeholder={LOOK_FIELD.placeholder[type]} />
          </OrConflict>
        )}
      </Labeled>
      <Labeled label={PROFILE_FIELD.label} hint={writing === undefined ? PROFILE_FIELD.hint : "AI 正在写…"} aside={<ExpandButton desk={desk} entity={entity} />} className={writing === undefined ? undefined : "writing"}>
        {(id) => (
          <OrConflict draft={draft} field={PROFILE_FIELD.field} label={PROFILE_FIELD.label}>
            <DraftInput draft={draft} field={PROFILE_FIELD.field} id={id} multiline rows={4} max={PROFILE_FIELD.max} placeholder={PROFILE_FIELD.placeholder[type]} shown={writing} />
          </OrConflict>
        )}
      </Labeled>
      <details className="cast-player">
        <summary>
          <b>玩家在图鉴里看到的</b>
          <span>{playerSummary(type, draft.value("player") as PlayerDraft)}</span>
          <IconChevronDown size={15} />
        </summary>
        <PlayerFields desk={desk} entity={entity} draft={draft} />
      </details>
      {children}
    </div>
  );
}

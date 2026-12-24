"use client";

/**
 * 单条件编辑器:变量 / 算子 / 值,值的控件跟随变量声明的类型。
 * 守卫边(ADR-016)、选项出现条件(ADR-057)与结算评语条件(ADR-064)共用。作品有章节时还能写「去过某章」(ADR-097)。
 * 组合条件(且/或/非,来自导入或 AI 起草)不能在这里改:只显示读法,可以清掉重设。
 * 实体变量显示人物名(康阿罗.trust),不露设定集 id。
 */
import type { Condition, VariableDecl } from "@actiwave/dsl";
import { Select } from "@/components/select";
import { conditionText, varLabel, visitedText, type ChapterNames, type EntityName } from "./chapter-view";

export const OPS_BY_TYPE: Record<string, Array<{ value: string; text: string }>> = {
  number: [
    { value: "eq", text: "=" },
    { value: "ne", text: "≠" },
    { value: "gt", text: ">" },
    { value: "gte", text: "≥" },
    { value: "lt", text: "<" },
    { value: "lte", text: "≤" },
  ],
  boolean: [
    { value: "eq", text: "=" },
    { value: "ne", text: "≠" },
  ],
  string: [
    { value: "eq", text: "=" },
    { value: "ne", text: "≠" },
  ],
};

type Leaf = Condition & { var: string };
type Op = NonNullable<Condition["op"]>;

/** 「去过某章」在下拉里的值;变量的值以「.」或人物 id 开头,不会撞 */
const VISIT = "visited:";
const BEEN = [
  { value: "yes" as const, label: "去过" },
  { value: "no" as const, label: "没去过" },
];

const declId = (v: { entity?: string; key: string }) => `${v.entity ?? ""}.${v.key}`;
const declLabel = (v: VariableDecl, entityName?: EntityName) => varLabel(v.entity, v.key, entityName);

export function ConditionEditor({
  value,
  variables,
  onChange,
  removeTitle,
  addPlaceholder = "选择变量添加条件…",
  entityName,
  chapters = [],
}: {
  value: Condition | undefined;
  variables: VariableDecl[];
  onChange: (next: Condition | undefined) => void;
  /** ✕ 按钮的说明(移除后语义因场景而异) */
  removeTitle: string;
  addPlaceholder?: string;
  /** 设定集 id → 名字;不传时实体变量显示 id */
  entityName?: EntityName;
  /** 作品的章:条件里能写「去过某章」 */
  chapters?: ChapterNames;
}) {
  const leaf = value?.var ? (value as Leaf) : undefined;
  const decl = leaf ? variables.find((v) => declId(v) === declId({ entity: leaf.entity, key: leaf.var })) : undefined;
  const varType = decl?.type ?? "number";
  const ops = OPS_BY_TYPE[varType] ?? OPS_BY_TYPE.number!;

  const visits = chapters.map((c) => ({ value: `${VISIT}${c.id}`, label: visitedText(c.id, chapters) }));

  const pick = (id: string) => {
    if (id.startsWith(VISIT)) return onChange({ visited: id.slice(VISIT.length), value: true });
    const d = variables.find((v) => declId(v) === id);
    if (!d) return;
    const op = d.type === "number" ? "gte" : "eq";
    const initial = d.type === "number" ? (d.initial ?? 0) : d.type === "boolean" ? (d.initial ?? true) : String(d.initial ?? "");
    onChange({ var: d.key, ...(d.entity ? { entity: d.entity } : {}), op, value: initial } as Leaf);
  };
  const patch = (p: Partial<Leaf>) => leaf && onChange({ ...leaf, ...p } as Leaf);

  const remove = (
    <button type="button" className="graph-btn ghost" title={removeTitle} onClick={() => onChange(undefined)}>
      ✕
    </button>
  );

  if (value?.visited) {
    const at = `${VISIT}${value.visited}`;
    return (
      <div className="graph-guard-row">
        <Select
          value={at}
          onChange={pick}
          options={[
            ...(visits.some((v) => v.value === at) ? [] : [{ value: at, label: "去过已删除的章" }]),
            ...variables.map((v) => ({ value: declId(v), label: declLabel(v, entityName) })),
            ...visits,
          ]}
        />
        <Select value={value.value === false ? "no" : "yes"} ariaLabel="去过还是没去过" onChange={(v) => onChange({ ...value, value: v === "yes" })} options={BEEN} />
        {remove}
      </div>
    );
  }

  if (value && !leaf) {
    return (
      <div className="graph-guard-compound">
        <span>{conditionText(value, entityName, chapters)}</span>
        <button type="button" className="graph-btn ghost" title={`${removeTitle}；组合条件在这里改不了，清掉后可以再选变量重设`} onClick={() => onChange(undefined)}>
          ✕
        </button>
      </div>
    );
  }

  if (!leaf) {
    if (variables.length === 0 && visits.length === 0) return <p className="graph-panel-hint">作品还没有变量，先到「概览」的「编辑设定」里点「添加」，加一个玩法变量。</p>;
    return (
      <div className="graph-guard-row">
        <Select
          value=""
          placeholder={addPlaceholder}
          onChange={(id) => id && pick(id)}
          options={[...variables.map((v) => ({ value: declId(v), label: `${declLabel(v, entityName)}(${v.type})` })), ...visits]}
        />
      </div>
    );
  }

  return (
    <div className="graph-guard-row">
      <Select
        value={declId({ entity: leaf.entity, key: leaf.var })}
        onChange={pick}
        options={[...variables.map((v) => ({ value: declId(v), label: declLabel(v, entityName) })), ...visits]}
      />
      <Select<Op>
        value={leaf.op ?? "eq"}
        onChange={(op) => patch({ op })}
        options={ops.map((o) => ({ value: o.value as Op, label: o.text }))}
      />
      {varType === "number" && (
        <input type="number" value={Number(leaf.value)} onChange={(e) => patch({ value: Number(e.target.value) || 0 })} />
      )}
      {varType === "boolean" && (
        <input type="checkbox" checked={Boolean(leaf.value)} onChange={(e) => patch({ op: "eq", value: e.target.checked })} />
      )}
      {varType === "string" && (
        <input value={String(leaf.value)} maxLength={100} onChange={(e) => patch({ value: e.target.value })} />
      )}
      {remove}
    </div>
  );
}

"use client";

/**
 * 单条件编辑器:变量 / 算子 / 值,值的控件跟随变量声明的类型。
 * 守卫边(ADR-016)与选项出现条件(ADR-057)共用;组合条件(且/或/非)仍未开放。
 */
import type { Condition, VariableDecl } from "@actiwave/dsl";
import { Select } from "@/components/select";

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

const declId = (v: { entity?: string; key: string }) => `${v.entity ?? ""}.${v.key}`;
const declLabel = (v: VariableDecl) => (v.entity ? `${v.entity}.${v.key}` : v.key);

export function ConditionEditor({
  value,
  variables,
  onChange,
  removeTitle,
  addPlaceholder = "选择变量添加条件…",
}: {
  value: Condition | undefined;
  variables: VariableDecl[];
  onChange: (next: Condition | undefined) => void;
  /** ✕ 按钮的说明(移除后语义因场景而异) */
  removeTitle: string;
  addPlaceholder?: string;
}) {
  const leaf = value?.var ? (value as Leaf) : undefined;
  const decl = leaf ? variables.find((v) => declId(v) === declId({ entity: leaf.entity, key: leaf.var })) : undefined;
  const varType = decl?.type ?? "number";
  const ops = OPS_BY_TYPE[varType] ?? OPS_BY_TYPE.number!;

  const pick = (id: string) => {
    const d = variables.find((v) => declId(v) === id);
    if (!d) return;
    const op = d.type === "number" ? "gte" : "eq";
    const initial = d.type === "number" ? (d.initial ?? 0) : d.type === "boolean" ? (d.initial ?? true) : String(d.initial ?? "");
    onChange({ var: d.key, ...(d.entity ? { entity: d.entity } : {}), op, value: initial } as Leaf);
  };
  const patch = (p: Partial<Leaf>) => leaf && onChange({ ...leaf, ...p } as Leaf);

  if (!leaf) {
    if (variables.length === 0) return <p className="graph-panel-hint">作品还没有声明变量,先在作品详情里添加。</p>;
    return (
      <div className="graph-guard-row">
        <Select
          value=""
          placeholder={addPlaceholder}
          onChange={(id) => id && pick(id)}
          options={variables.map((v) => ({ value: declId(v), label: `${declLabel(v)}(${v.type})` }))}
        />
      </div>
    );
  }

  return (
    <div className="graph-guard-row">
      <Select
        value={declId({ entity: leaf.entity, key: leaf.var })}
        onChange={pick}
        options={variables.map((v) => ({ value: declId(v), label: declLabel(v) }))}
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
      <button type="button" className="graph-btn ghost" title={removeTitle} onClick={() => onChange(undefined)}>
        ✕
      </button>
    </div>
  );
}

"use client";

/**
 * 开启条件(ADR-097):一条一行,变量用创作者写的说明当名字,比较用「至少」「最多」这样的说法。
 * 除了变量,也能写「去过某章」。几条之间可以是都要满足,或满足一条就行;更复杂的条件(导入、AI 写的)在这里改不了,只显示读法,可以清掉重设。
 */
import { varKeyOf, visitKeyOf, type Condition, type VariableDecl } from "@actiwave/dsl";
import { IslandIcon } from "@/components/icons";
import { Select } from "@/components/select";
import { Tabs } from "@/components/tabs";
import { conditionText, type ChapterNames, type EntityName } from "../graph/chapter-view";
import { conditionRows, leafKey, rowsCondition } from "./route-view";

type Op = NonNullable<Condition["op"]>;
const NUMBER_OPS: Array<{ value: Op; label: string }> = [
  { value: "gte", label: "至少" },
  { value: "lte", label: "最多" },
  { value: "gt", label: "大于" },
  { value: "lt", label: "小于" },
  { value: "eq", label: "正好" },
  { value: "ne", label: "不是" },
];
const TEXT_OPS: Array<{ value: Op; label: string }> = [
  { value: "eq", label: "是" },
  { value: "ne", label: "不是" },
];
const MAX_ROWS = 6;

export function ConditionRows({
  value,
  variables,
  chapters,
  titleOf,
  entityName,
  onChange,
}: {
  value: Condition | undefined;
  variables: readonly VariableDecl[];
  /** 能写「去过」的章 */
  chapters: ChapterNames;
  titleOf: (key: string) => string;
  entityName: EntityName;
  onChange: (next: Condition | undefined) => void;
}) {
  const parsed = conditionRows(value);
  if (!parsed)
    return (
      <div className="route-cond-row">
        <span className="route-cond-text">{conditionText(value!, entityName, chapters)}</span>
        <button type="button" className="route-icon-btn" aria-label="清掉这个条件" title="清掉这个条件；组合条件在这里改不了，清掉后可以重新加" onClick={() => onChange(undefined)}>
          <IslandIcon name="close" size={16} />
        </button>
      </div>
    );
  const { mode, rows } = parsed;
  const keyOf = (v: { entity?: string; key: string }) => varKeyOf(v.entity, v.key);
  const first = (d: VariableDecl): Condition => ({
    var: d.key,
    ...(d.entity ? { entity: d.entity } : {}),
    op: d.type === "number" ? "gte" : "eq",
    value: d.type === "number" ? Number(d.initial ?? 0) + 1 : d.type === "boolean" ? true : String(d.initial ?? ""),
  });
  const items: Array<{ key: string; leaf: () => Condition }> = [
    ...variables.map((v) => ({ key: keyOf(v), leaf: () => first(v) })),
    ...chapters.map((c) => ({ key: visitKeyOf(c.id), leaf: () => ({ visited: c.id, value: true }) })),
  ];
  const put = (next: readonly Condition[], how = mode) => onChange(rowsCondition(how, next));
  const patch = (i: number, p: Partial<Condition>) => put(rows.map((r, at) => (at === i ? { ...r, ...p } : r)));

  if (items.length === 0) return <p className="route-hint">作品还没有变量。先到「概览」的「编辑设定」里点「添加」，加一个玩法变量，比如「信任」。</p>;
  return (
    <>
      {rows.map((leaf, i) => {
        const key = leafKey(leaf);
        const decl = variables.find((v) => keyOf(v) === key);
        const type = decl?.type ?? (typeof leaf.value as "number" | "boolean" | "string");
        return (
          <div key={i} className="route-cond-row">
            <Select
              size="sm"
              value={key}
              title={titleOf(key)}
              ariaLabel="看哪个变量，或者去过哪一章"
              onChange={(k) => {
                const item = items.find((x) => x.key === k);
                if (item) put(rows.map((r, at) => (at === i ? item.leaf() : r)));
              }}
              options={[...(items.some((x) => x.key === key) ? [] : [{ value: key, label: leaf.visited ? "去过已删除的章" : `${key}（已删除）` }]), ...items.map((x) => ({ value: x.key, label: titleOf(x.key) }))]}
            />
            {type === "boolean" ? (
              <Select<"yes" | "no">
                size="sm"
                value={(leaf.value === true) === (leaf.op !== "ne") ? "yes" : "no"}
                ariaLabel="要是还是否"
                onChange={(v) => patch(i, leaf.visited ? { value: v === "yes" } : { op: "eq", value: v === "yes" })}
                options={[
                  { value: "yes", label: "是" },
                  { value: "no", label: "否" },
                ]}
              />
            ) : (
              <>
                <Select<Op> size="sm" value={leaf.op ?? "eq"} ariaLabel="怎么比" onChange={(op) => patch(i, { op })} options={type === "number" ? NUMBER_OPS : TEXT_OPS} />
                {type === "number" ? (
                  <input type="number" aria-label="数值" value={Number(leaf.value)} onChange={(e) => patch(i, { value: Number(e.target.value) || 0 })} />
                ) : (
                  <input aria-label="内容" value={String(leaf.value)} maxLength={100} onChange={(e) => patch(i, { value: e.target.value })} />
                )}
              </>
            )}
            <button type="button" className="route-icon-btn" aria-label="去掉这个条件" onClick={() => put(rows.filter((_, at) => at !== i))}>
              <IslandIcon name="close" size={16} />
            </button>
          </div>
        );
      })}
      {rows.length > 1 && (
        <Tabs<"all" | "any">
          label="几个条件之间"
          size="sm"
          stretch
          value={mode}
          onChange={(how) => put(rows, how)}
          items={[
            { value: "all", label: "都要满足" },
            { value: "any", label: "满足一个就行" },
          ]}
        />
      )}
      {rows.length < MAX_ROWS && (
        <button type="button" className={rows.length ? "route-more" : "graph-btn route-add-cond"} onClick={() => put([...rows, (items.find((x) => !rows.some((r) => leafKey(r) === x.key)) ?? items[0]!).leaf()])}>
          <IslandIcon name="plus" size={16} />
          {rows.length ? "再加一个" : "加一个条件"}
        </button>
      )}
    </>
  );
}

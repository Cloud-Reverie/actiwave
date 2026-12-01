import { describe, expect, it } from "vitest";
import { createElement, useState } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { ChoiceCard, VarEffect, VariableDecl } from "@actiwave/dsl";
import { deriveVarCards, useVarCards, type VarCard } from "./var-cards";

const decl = (key: string, entity?: string): VariableDecl => ({
  key,
  ...(entity ? { entity } : {}),
  type: "number",
  initial: 0,
});
const fx = (key: string, entity?: string): VarEffect => ({
  key,
  ...(entity ? { entity } : {}),
  op: "add",
  value: 1,
});
const card = (id: string, ...effects: VarEffect[][]): ChoiceCard => ({
  id,
  anchorBeat: "b1",
  narration: "",
  options: effects.map((e, i) => ({ id: `${id}-o${i}`, label: `选项 ${i}`, effects: e })),
});

describe("变量卡派生(ADR-023)", () => {
  it("分镜效果与选项效果都算引用;没被引用的声明不出卡,顺序跟声明一致", () => {
    const vars = [decl("courage"), decl("gold"), decl("fear")];
    const cards = deriveVarCards(vars, [fx("fear")], [card("c1", [fx("courage")], [fx("courage"), fx("fear")])]);
    expect(cards.map((c) => [c.id, c.touchedBy])).toEqual([
      [".courage", 2],
      [".fear", 2],
    ]);
  });

  it("实体变量与全局变量同名 key 不互串(P-40)", () => {
    const vars = [decl("trust"), decl("trust", "kang")];
    const cards = deriveVarCards(vars, [fx("trust", "kang")], []);
    expect(cards.map((c) => c.id)).toEqual(["kang.trust"]);
  });
});

/**
 * 同一个组件实例连续渲染两次,收集每次拿到的变量卡。
 * 服务端渲染里,组件在渲染期 setState 会立刻重渲染同一个实例,useMemo 的缓存保留,
 * 正好模拟「分镜已到、作品查询还在路上时页面又渲染了一次」。
 */
function renderTwice(
  project: { variables: VariableDecl[] } | undefined,
  shotEffects: VarEffect[] | undefined,
  choices: ChoiceCard[],
): VarCard[][] {
  const seen: VarCard[][] = [];
  function Probe() {
    const [pass, setPass] = useState(0);
    seen.push(useVarCards(project, shotEffects, choices).varCards);
    if (pass === 0) setPass(1);
    return null;
  }
  renderToStaticMarkup(createElement(Probe));
  return seen;
}

describe("变量卡在重渲染之间引用不变(P-118)", () => {
  const effects = [fx("courage")];
  const choices = [card("c1", [fx("courage")], [])];

  it("作品还没返回:两次渲染给同一份(空)变量卡,节点重建 effect 不会被反复触发", () => {
    const seen = renderTwice(undefined, effects, choices);
    expect(seen).toHaveLength(2);
    expect(seen[0]).toEqual([]);
    expect(seen[1]).toBe(seen[0]);
  });

  it("作品已返回:同样引用不变", () => {
    const seen = renderTwice({ variables: [decl("courage")] }, effects, choices);
    expect(seen).toHaveLength(2);
    expect(seen[0]?.map((c) => c.id)).toEqual([".courage"]);
    expect(seen[1]).toBe(seen[0]);
  });
});

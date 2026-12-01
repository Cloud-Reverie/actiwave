/**
 * 分镜画布的变量卡(ADR-023 派生视图):分镜效果与选项效果引用到哪条变量声明,画布上就有哪张变量卡,
 * 删掉引用卡就消失。卡 id 是复合锚 `${entity ?? ""}.${key}`,实体变量同名 key 不互串(P-40)。
 */
import { useMemo } from "react";
import type { ChoiceCard, VarEffect, VariableDecl } from "@actiwave/dsl";

export type VarCard = { decl: VariableDecl; id: string; touchedBy: number };

const anchorOf = (v: { entity?: string; key: string }) => `${v.entity ?? ""}.${v.key}`;

/** 按引用次数派生变量卡;没被引用的声明不出卡,顺序跟声明一致 */
export function deriveVarCards(
  variables: readonly VariableDecl[],
  shotEffects: readonly VarEffect[],
  choices: readonly ChoiceCard[],
): VarCard[] {
  const touch = new Map<string, number>();
  const add = (e: VarEffect) => touch.set(anchorOf(e), (touch.get(anchorOf(e)) ?? 0) + 1);
  shotEffects.forEach(add);
  for (const c of choices) for (const o of c.options) o.effects.forEach(add);
  return variables
    .map((decl) => ({ decl, id: anchorOf(decl), touchedBy: touch.get(anchorOf(decl)) ?? 0 }))
    .filter((x) => x.touchedBy > 0);
}

/** 作品还没返回时的变量声明。必须是同一个数组:`?? []` 每次渲染都是新的,变量卡跟着变,
 *  节点重建 effect 每次都重跑、每次都 setNodes,整页加载时分镜先到就无限循环白屏(P-39、P-118) */
const NO_VARIABLES: VariableDecl[] = [];

/** 作品的变量声明与本分镜的变量卡。输入没变时两者在重渲染之间引用不变(变量卡进节点重建 effect 的依赖) */
export function useVarCards(
  project: { variables: VariableDecl[] } | undefined,
  shotEffects: VarEffect[] | undefined,
  choices: ChoiceCard[],
) {
  const variables = project?.variables ?? NO_VARIABLES;
  const varCards = useMemo(
    () => deriveVarCards(variables, shotEffects ?? [], choices),
    [variables, shotEffects, choices],
  );
  return { variables, varCards };
}

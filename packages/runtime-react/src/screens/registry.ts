import { createContext, useContext, type ComponentType } from "react";

/**
 * 版式注册表（ADR-061、播放器皮肤执行计划 A1）：每个页面槽位一张「版式值 → 组件」表，
 * 同一槽位的所有版式读同一份页面数据（Props），主题只挑一个值。
 * 目前每个槽位只有 classic（即改版前的外观）；A2 起由主题的版式套装经 LayoutChoiceContext 填值。
 */
export type ScreenSlot = "title" | "select" | "subtitle" | "choices" | "ending";

export type LayoutChoice = Partial<Record<ScreenSlot, string>>;

export const LayoutChoiceContext = createContext<LayoutChoice>({});

export type LayoutRegistry<P> = { classic: ComponentType<P> } & Partial<Record<string, ComponentType<P>>>;

/** 按当前主题选中的版式值取组件；没选或值未注册时用 classic */
export function useScreenLayout<P>(slot: ScreenSlot, registry: LayoutRegistry<P>): ComponentType<P> {
  const value = useContext(LayoutChoiceContext)[slot];
  return (value ? registry[value] : undefined) ?? registry.classic;
}

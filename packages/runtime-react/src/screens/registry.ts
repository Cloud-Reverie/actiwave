import { createContext, useContext, useMemo, type ComponentType } from "react";
import type { PlayBundle } from "@actiwave/runtime-core";
import { BASE_PLAYER_KIT, normalizeTheme, resolvePlayerSkin, type PlayerKit, type PlayerSlot } from "@actiwave/theme";

/**
 * 版式注册表（ADR-061、播放器皮肤执行计划 A1/A2）：每个页面槽位一张「版式值 → 组件」表，
 * 同一槽位的所有版式读同一份页面数据（Props），主题只挑一个值。
 * 版式值与 @actiwave/theme 的 PLAYER_SLOT_BASE 对应；当前套装由 ActiwavePlayer 用
 * resolvePlayerSkin 解析后经 PlayerKitContext 下发。
 */
export const PlayerKitContext = createContext<PlayerKit>(BASE_PLAYER_KIT);

/** 主题 → 整套版式（发布包里的主题可能是旧数据，先归一化） */
export function useResolvedKit(theme: PlayBundle["theme"] | null | undefined): PlayerKit {
  return useMemo(() => resolvePlayerSkin(theme ? normalizeTheme(theme) : null).kit, [theme]);
}

export function usePlayerKit(): PlayerKit {
  return useContext(PlayerKitContext);
}

/** 必须登记现状版式（BASE_PLAYER_KIT 里该槽位的值），其余版式逐个加入 */
export type LayoutRegistry<P> = Partial<Record<string, ComponentType<P>>>;

/** 按当前套装取组件；该值还没有实现（主题新、播放器旧）时退回现状版式 */
export function useScreenLayout<P>(slot: PlayerSlot, registry: LayoutRegistry<P>): ComponentType<P> {
  const value = usePlayerKit()[slot];
  const Layout = registry[value] ?? registry[BASE_PLAYER_KIT[slot]];
  if (!Layout) throw new Error(`版式注册表缺少 ${slot} 的现状版式 ${BASE_PLAYER_KIT[slot]}`);
  return Layout;
}

import { createContext, useContext, useMemo, type ComponentType } from "react";
import type { PlayBundle } from "@actiwave/runtime-core";
import { adoptFrozenSkin, BASE_PLAYER_KIT, normalizeTheme, resolvePlayerSkin, type PlayerKit, type PlayerSlot } from "@actiwave/theme";

/**
 * 版式注册表（ADR-061、播放器皮肤执行计划 A1/A2）：每个页面槽位一张「版式值 → 组件」表，
 * 同一槽位的所有版式读同一份页面数据（Props），主题只挑一个值。
 * 版式值与 @actiwave/theme 的 PLAYER_SLOT_BASE 对应；当前套装由 ActiwavePlayer 用
 * resolvePlayerSkin 解析后经 PlayerKitContext 下发。
 */
export const PlayerKitContext = createContext<PlayerKit>(BASE_PLAYER_KIT);

/**
 * 发布包 → 按发布时的样子渲染（ADR-061 补充五）：有皮肤快照时登记冻结的纹样包、主题改指向它，
 * 并给出发布时的版式；没有快照（旧包、草稿试玩以外的老数据）时原样返回。
 * 必须是播放器的第一个 hook：后面的样式与回廊都按改指向后的主题查纹样包。
 */
export function useAdoptedBundle(bundle: PlayBundle): { bundle: PlayBundle; kit?: PlayerKit } {
  return useMemo(() => {
    const adopted = adoptFrozenSkin(bundle.theme, bundle.skin);
    if (!adopted.kit) return { bundle };
    return { bundle: adopted.theme === bundle.theme ? bundle : { ...bundle, theme: adopted.theme }, kit: adopted.kit };
  }, [bundle]);
}

/**
 * 主题 → 整套版式：有发布时的版式就用它；改版前发布的作品（legacy）用现状版式；否则按主题现算
 * （草稿试玩、试衣间；发布包里的主题可能是旧数据，先归一化）。
 */
export function resolveKitFor(theme: PlayBundle["theme"] | null | undefined, frozen?: PlayerKit, legacy = false): PlayerKit {
  if (frozen) return frozen;
  if (legacy) return { ...BASE_PLAYER_KIT };
  return resolvePlayerSkin(theme ? normalizeTheme(theme) : null).kit;
}

export function useResolvedKit(theme: PlayBundle["theme"] | null | undefined, frozen?: PlayerKit, legacy = false): PlayerKit {
  return useMemo(() => resolveKitFor(theme, frozen, legacy), [theme, frozen, legacy]);
}

/**
 * 已发布作品的发布包没有皮肤快照 = 在播放器改版（ADR-061 1A）之前发布：按改版前的样子渲染
 * （现状版式、没有呼吸与氛围动效），重新发布才换新版式（ADR-053，ADR-061 补充八）。
 */
export const isLegacyPublished = (published: boolean | undefined, bundle: Pick<PlayBundle, "skin">) => published === true && bundle.skin === undefined;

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

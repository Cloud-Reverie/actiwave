/**
 * 播放器皮肤解析（ADR-061）：主题 → 一整套播放器版式。
 * 优先级：主题里的覆盖项（player）> 纹样包的版式套装（kit）> 现状套装（BASE_PLAYER_KIT）。
 * 每一层都按「所选纹样包下的合法取值」过滤，非法值跳过，落到下一层。
 *
 * 配色仍由 derivePlayerTokens 从色板推导，与版式各自独立。
 * A3 起发布时把解析结果写进发布包（bundle.skin），玩家端按发布时的结果渲染（ADR-061 补充五）。
 */
import { getOrnament } from "./ornaments";
import { BASE_PLAYER_KIT, PLAYER_SLOTS, playerSlotValues, type PlayerKit, type ThemeSpec } from "./schema";

export interface PlayerSkin {
  kit: PlayerKit;
  /** 套装与图形来自哪个纹样包的哪个版本；没选纹样包时缺省 */
  pack?: { id: string; version: number };
}

export function resolvePlayerSkin(theme: ThemeSpec | null | undefined): PlayerSkin {
  const kit: PlayerKit = { ...BASE_PLAYER_KIT };
  if (!theme) return { kit };
  const pack = getOrnament(theme.ornament);
  for (const layer of [pack?.kit, theme.player]) {
    if (!layer) continue;
    for (const slot of PLAYER_SLOTS) {
      const value = layer[slot];
      if (value !== undefined && playerSlotValues(slot, pack?.id).includes(value)) kit[slot] = value;
    }
  }
  return pack ? { kit, pack: { id: pack.id, version: pack.version } } : { kit };
}

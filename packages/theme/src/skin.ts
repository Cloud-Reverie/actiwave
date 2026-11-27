/**
 * 播放器皮肤解析（ADR-061 补充六）：主题 → 一整套播放器版式。
 * 优先级（高 → 低）：
 *   1. 主题自己的 player（自有主题复制时写入的完整套装，作者之后改的也在这里）
 *   2. 基础预设的套装（只对引用状态生效：source = "preset"）
 *   3. 纹样包的套装（kit）
 *   4. 现状（BASE_PLAYER_KIT）
 * 每一层都按「所选纹样包下的合法取值」过滤，非法值跳过，落到下一层。自有主题缺的槽位（如以后新增的）
 * 因此按纹样包套装、现状补齐。
 *
 * 配色仍由 derivePlayerTokens 从色板推导，与版式各自独立。
 * A3 起发布时把解析结果写进发布包（bundle.skin），玩家端按发布时的结果渲染（ADR-061 补充五）。
 */
import { getOrnament } from "./ornaments";
import { getPreset } from "./presets";
import { BASE_PLAYER_KIT, PLAYER_SLOTS, normalizeTheme, playerSlotValues, type PlayerKit, type ThemeSpec } from "./schema";

export interface PlayerSkin {
  kit: PlayerKit;
  /** 套装与图形来自哪个纹样包的哪个版本；没选纹样包时缺省 */
  pack?: { id: string; version: number };
}

export function resolvePlayerSkin(theme: ThemeSpec | null | undefined): PlayerSkin {
  const kit: PlayerKit = { ...BASE_PLAYER_KIT };
  if (!theme) return { kit };
  const pack = getOrnament(theme.ornament);
  const presetKit = theme.source === "preset" ? getPreset(theme.preset)?.kit : undefined;
  for (const layer of [pack?.kit, presetKit, theme.player]) {
    if (!layer) continue;
    for (const slot of PLAYER_SLOTS) {
      const value = layer[slot];
      if (value !== undefined && playerSlotValues(slot, pack?.id).includes(value)) kit[slot] = value;
    }
  }
  return pack ? { kit, pack: { id: pack.id, version: pack.version } } : { kit };
}

/**
 * 变成作品自己的一份主题（ADR-061 补充六）：换上新的 id，写入当前解析出的完整版式套装。
 * - 引用状态（预设）：来源改为 custom，记下 basedOn，去掉预设 id。
 * - 已是自有主题（AI 方案、「我的预设」、别的作品的副本）：保留来源与 basedOn，只换 id、补全套装。
 * id 由调用方生成（前端用 crypto.randomUUID），本函数保持纯函数。
 */
export function ownTheme(theme: ThemeSpec, id: string): ThemeSpec {
  const kit = resolvePlayerSkin(theme).kit;
  const { preset, ...rest } = theme;
  const owned: ThemeSpec =
    theme.source === "preset" ? { ...rest, source: "custom", ...(preset ? { basedOn: preset } : {}) } : { ...rest };
  return normalizeTheme({ ...owned, id, player: kit });
}

/** 生成自有主题 id 的约定格式：t_ + 16 位十六进制 */
export function themeIdFrom(uuid: string): string {
  return `t_${uuid.replace(/-/g, "").slice(0, 16)}`;
}

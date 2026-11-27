/**
 * 播放器皮肤解析（ADR-061 补充六）：主题 → 一整套播放器版式。
 * 优先级（高 → 低）：
 *   1. 主题自己的 player（自有主题复制时写入的完整套装，作者之后改的也在这里）
 *   2. 基础预设的套装（只对引用状态生效：source = "preset"）
 *   3. 纹样包的套装（kit）
 *   4. 现状（BASE_PLAYER_KIT）
 * 每一层都按「所选纹样包下已实现的取值」（readyPlayerValues）过滤，非法或还没实现的值跳过，落到下一层。
 * 自有主题缺的槽位（如以后新增的）因此按纹样包套装、现状补齐。
 *
 * 配色仍由 derivePlayerTokens 从色板推导，与版式各自独立。
 * A3 起发布时把解析结果写进发布包（bundle.skin），玩家端按发布时的结果渲染（ADR-061 补充五）。
 */
import { getOrnament } from "./ornaments";
import { getPreset } from "./presets";
import { BASE_PLAYER_KIT, PLAYER_SLOTS, normalizeTheme, playerSlotValues, readyPlayerValues, type PlayerKit, type PlayerSlot, type ThemeSpec } from "./schema";

export interface PlayerSkin {
  kit: PlayerKit;
  /** 套装与图形来自哪个纹样包的哪个版本；没选纹样包时缺省 */
  pack?: { id: string; version: number };
}

/**
 * 按优先级叠加各层套装；accept 决定某槽位的取值能否采用。
 * presetKitOf 缺省时只有引用状态取预设套装；defaultPlayerKit 还会取自有主题 basedOn 的预设。
 */
function layerKit(
  theme: ThemeSpec,
  accept: (slot: PlayerSlot, ornament: string | undefined) => string[],
  { own = true, basedOn = false }: { own?: boolean; basedOn?: boolean } = {},
): PlayerKit {
  const kit: PlayerKit = { ...BASE_PLAYER_KIT };
  const pack = getOrnament(theme.ornament);
  const presetId = theme.source === "preset" ? theme.preset : basedOn ? theme.basedOn : undefined;
  const presetKit = presetId ? getPreset(presetId)?.kit : undefined;
  for (const layer of [pack?.kit, presetKit, own ? theme.player : undefined]) {
    if (!layer) continue;
    for (const slot of PLAYER_SLOTS) {
      const value = layer[slot];
      if (value !== undefined && accept(slot, pack?.id).includes(value)) kit[slot] = value;
    }
  }
  return kit;
}

export function resolvePlayerSkin(theme: ThemeSpec | null | undefined): PlayerSkin {
  if (!theme) return { kit: { ...BASE_PLAYER_KIT } };
  const kit = layerKit(theme, readyPlayerValues);
  const pack = getOrnament(theme.ornament);
  return pack ? { kit, pack: { id: pack.id, version: pack.version } } : { kit };
}

/**
 * 「恢复默认版式」（样式面板播放器组，A11）：不看作者改过的 player，只按纹样包套装与来源预设
 * （引用状态的 preset，或自有主题 basedOn 的预设）叠出的套装。与 ownTheme 一样写声明值（只看合法性）。
 */
export function defaultPlayerKit(theme: ThemeSpec): PlayerKit {
  return layerKit(theme, playerSlotValues, { own: false, basedOn: true });
}

/**
 * 变成作品自己的一份主题（ADR-061 补充六）：换上新的 id，写入完整版式套装。
 * 写入的是各层声明的套装（只看合法性，不看就绪）：版式还没实现时副本里记着设计意图，渲染与发布仍按就绪闸门
 * 回落现状；版式上线后，没发布过的草稿随之显示新版式，已发布的作品要重新发布才变。
 * - 引用状态（预设）：来源改为 custom，记下 basedOn，去掉预设 id。
 * - 已是自有主题（AI 方案、「我的预设」、别的作品的副本）：保留来源与 basedOn，只换 id、补全套装。
 * id 由调用方生成（前端用 crypto.randomUUID），本函数保持纯函数。
 */
export function ownTheme(theme: ThemeSpec, id: string): ThemeSpec {
  const kit = layerKit(theme, playerSlotValues);
  const { preset, ...rest } = theme;
  const owned: ThemeSpec =
    theme.source === "preset" ? { ...rest, source: "custom", ...(preset ? { basedOn: preset } : {}) } : { ...rest };
  return normalizeTheme({ ...owned, id, player: kit });
}

/** 生成自有主题 id 的约定格式：t_ + 16 位十六进制 */
export function themeIdFrom(uuid: string): string {
  return `t_${uuid.replace(/-/g, "").slice(0, 16)}`;
}

/**
 * 发布固化（ADR-061 补充五、播放器皮肤执行计划 A3）。
 *
 * 发布时（服务端）：freezePlayerSkin 把解析好的整套版式、所选纹样包的完整图形数据写进发布包的 skin；
 * 玩家端：adoptFrozenSkin 把快照登记进冻结表（键「id@版本」），让主题改指向这份快照，并给出发布时的版式。
 * 于是纹样包代码以后怎么升级（改图形、改套装、删取值），已发布的作品都按发布时的样子渲染，重新发布才更新。
 *
 * 快照由我们的代码从可信的纹样包生成，不接受作者或 AI 输入；读入时仍做一遍形状检查，不合格就忽略快照，
 * 按现行纹样包渲染（与没有快照的老发布包相同）。
 */
import { frozenOrnamentKey, getOrnament, registerFrozenOrnament, type OrnamentPack } from "./ornaments";
import { BASE_PLAYER_KIT, PLAYER_SLOTS, playerSlotValues, type PlayerKit, type ThemeSpec } from "./schema";
import { resolvePlayerSkin } from "./skin";

/** 纹样包快照：渲染需要的全部数据，不含文化小注与资料来源 */
export type FrozenOrnamentPack = Omit<OrnamentPack, "note" | "sources">;

/** 发布包里的播放器皮肤 */
export interface FrozenPlayerSkin {
  /** 发布时解析出的整套版式 */
  kit: PlayerKit;
  /** 发布时所用纹样包的快照；主题没选纹样包时缺省 */
  pack?: FrozenOrnamentPack;
  /**
   * 纹样包位图素材的地址（ADR-061 补充九）：服务端组装发布包时按对象存储里已同步的素材填写，
   * 发布时随文件清单绑定到版本，导出按 URL 扫描打包。草稿试玩同样填写；没有素材或未同步时缺省。
   */
  assets?: PackAssetUrls;
}

export interface PackAssetUrls {
  /** 回廊底层全景（B2c） */
  backdrop?: { landscape: string; portrait: string };
  /** 位图铭牌的常态与高亮，可带主按钮的一张（ADR-072 补充） */
  plate?: PlateUrls;
  /** 主菜单入口图标（ADR-072 补充） */
  menuIcons?: { gallery: string; codex: string; ending: string };
}

/**
 * 发布包里的全景地址：只认 http(s)、站内相对路径与导出包地址（`awpkg://`，Mac / iOS 壳换成 `awpkg://localhost/…`），
 * 其余（含旧包没有、javascript: 等）返回 undefined。地址会写进 CSS url()，所以也不收引号、括号与空白。
 */
export function backdropOf(skin: unknown): { landscape: string; portrait: string } | undefined {
  if (!isObject(skin) || !isObject(skin.assets) || !isObject(skin.assets.backdrop)) return undefined;
  const { landscape, portrait } = skin.assets.backdrop;
  return isBackdropUrl(landscape) && isBackdropUrl(portrait) ? { landscape, portrait } : undefined;
}

export interface PlateUrls {
  normal: string;
  active: string;
  primary?: string;
}

/**
 * 发布包里的位图铭牌地址（规则同 backdropOf）；常态或高亮没有、不合格时 undefined，播放器退回矢量名牌。
 * 主按钮那张可选，不合格时只丢掉它（主按钮改用高亮那张）。
 */
export function plateOf(skin: unknown): PlateUrls | undefined {
  if (!isObject(skin) || !isObject(skin.assets) || !isObject(skin.assets.plate)) return undefined;
  const { normal, active, primary } = skin.assets.plate;
  if (!isBackdropUrl(normal) || !isBackdropUrl(active)) return undefined;
  return isBackdropUrl(primary) ? { normal, active, primary } : { normal, active };
}

/** 发布包里主菜单入口图标的地址（规则同 backdropOf）；没有或不合格时 undefined，铭牌菜单画平台线性图标 */
export function menuIconsOf(skin: unknown): { gallery: string; codex: string; ending: string } | undefined {
  if (!isObject(skin) || !isObject(skin.assets) || !isObject(skin.assets.menuIcons)) return undefined;
  const { gallery, codex, ending } = skin.assets.menuIcons;
  return isBackdropUrl(gallery) && isBackdropUrl(codex) && isBackdropUrl(ending) ? { gallery, codex, ending } : undefined;
}

/** 全景地址检查（同 backdropOf 的规则） */
export const isBackdropUrl = (u: unknown): u is string => typeof u === "string" && /^(https?:\/\/|awpkg:\/\/|\/)[^"'()\s<>]*$/.test(u);

/**
 * 回廊底层用哪张全景（ADR-063 C9）：剧情线自己的画卷背景优先，其次纹样包全景。
 * 竖屏依次找本线竖版、纹样包竖版、本线横版（裁切铺满）；都没有时返回 undefined，回廊退回封面虚化。
 */
export function galleryPanorama(line: { landscape?: unknown; portrait?: unknown } | undefined, skin: unknown, portrait: boolean): string | undefined {
  const ownLandscape = isBackdropUrl(line?.landscape) ? line.landscape : undefined;
  const ownPortrait = isBackdropUrl(line?.portrait) ? line.portrait : undefined;
  const pack = backdropOf(skin);
  return portrait ? (ownPortrait ?? pack?.portrait ?? ownLandscape) : (ownLandscape ?? pack?.landscape);
}

/** 发布时调用：主题 → 皮肤快照（纯数据，可直接 JSON 序列化） */
export function freezePlayerSkin(theme: ThemeSpec): FrozenPlayerSkin {
  const { kit } = resolvePlayerSkin(theme);
  const pack = getOrnament(theme.ornament);
  if (!pack) return { kit };
  const { note: _note, sources: _sources, ...data } = pack;
  return { kit, pack: JSON.parse(JSON.stringify(data)) as FrozenOrnamentPack };
}

/** SVG 路径只允许命令字母、数字与分隔符 */
const PATH_RE = /^[MmLlHhVvCcSsQqTtAaZz0-9.,\s+\-eE]*$/;
const PACK_ID_RE = /^[a-z0-9-]{1,32}$/;

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

/** 快照里所有 d 字段都是合法路径、没有可执行内容 */
function pathsClean(value: unknown): boolean {
  if (Array.isArray(value)) return value.every(pathsClean);
  if (!isObject(value)) return typeof value !== "string" || !/[<>]/.test(value);
  return Object.entries(value).every(([key, v]) => (key === "d" ? typeof v === "string" && PATH_RE.test(v) : pathsClean(v)));
}

export function isFrozenOrnamentPack(value: unknown): value is FrozenOrnamentPack {
  return (
    isObject(value) &&
    typeof value.id === "string" &&
    PACK_ID_RE.test(value.id) &&
    typeof value.version === "number" &&
    Number.isInteger(value.version) &&
    value.version >= 1 &&
    typeof value.name === "string" &&
    isObject(value.adds) &&
    pathsClean(value)
  );
}

export interface AdoptedSkin {
  /** 改指向冻结快照的主题；没有可用快照时就是传入的主题 */
  theme: ThemeSpec | undefined;
  /** 发布时的版式；没有可用快照时缺省（调用方按主题现算） */
  kit?: PlayerKit;
}

/** 玩家端调用：发布包里的 theme + skin → 按发布时的样子渲染所需的主题与版式 */
export function adoptFrozenSkin(theme: ThemeSpec | undefined, skin: unknown): AdoptedSkin {
  if (!theme || !isObject(skin) || !isObject(skin.kit)) return { theme };
  let adopted = theme;
  if (skin.pack !== undefined) {
    if (!isFrozenOrnamentPack(skin.pack)) return { theme };
    // 快照对应的就是主题里的纹样包；对不上说明数据被改过，放弃快照
    if (skin.pack.id !== theme.ornament) return { theme };
    const key = registerFrozenOrnament({ ...skin.pack, note: "", sources: [] });
    adopted = { ...theme, ornament: key };
  }
  const raw = skin.kit as Record<string, unknown>;
  const kit: PlayerKit = { ...BASE_PLAYER_KIT };
  for (const slot of PLAYER_SLOTS) {
    const value = raw[slot];
    if (typeof value === "string" && playerSlotValues(slot, adopted.ornament).includes(value)) kit[slot] = value;
  }
  return { theme: adopted, kit };
}


/**
 * 纹样包注册表（规格 §4.3）。纹样包是一组手工设计的 SVG，赋予文化主题辨识度；
 * 主题 JSON 只引用包 id，AI 只能挑选已有的包。首批纹样包在 T8 逐套加入。
 */

/** 纹样包可追加的枚举槽位 */
export type OrnamentSlot = "frame" | "plaque" | "ending" | "marker" | "texture";

/** 一段 SVG：viewBox 与内部图形（path、g 等元素的字符串），不含 <svg> 外壳与脚本 */
export interface SvgFragment {
  viewBox: string;
  body: string;
}

export interface OrnamentPack {
  id: string;
  /** 显示名，如「唐·宫阙」 */
  name: string;
  /** 追加的枚举值：主题选用了本包时，这些值在对应字段里合法 */
  adds: Partial<Record<OrnamentSlot, string[]>>;
  /** 各部件的 SVG；键为部件名（如 frame-edge、corner、plaque:cartouche、ending:lotus、track-pattern、texture-main） */
  parts: Record<string, SvgFragment>;
  /** 文化小注（显示在样式面板） */
  note?: string;
  /** 资料来源（规格 §4.5：每套附可靠的文化资料来源） */
  sources: string[];
}

const registry = new Map<string, OrnamentPack>();

/** 注册纹样包；id 重复时覆盖（便于开发期热更新） */
export function registerOrnament(pack: OrnamentPack): void {
  registry.set(pack.id, pack);
}

export function getOrnament(id: string | undefined): OrnamentPack | undefined {
  return id ? registry.get(id) : undefined;
}

export function listOrnaments(): OrnamentPack[] {
  return [...registry.values()];
}

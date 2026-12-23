/**
 * 一张图能不能拿来当首帧、尾帧或参考图(视频、出图、画布板共用一条规则):
 * 已就绪的单张图(AI 出的或上传的),或者已采纳的图组(还在临时目录里的图组不行)。
 * 指定了图组里的哪一张(variant)时,那一张要有文件。
 */
export interface ImageRowLike {
  kind: string;
  status: string;
  adopted: boolean;
  storageKey: string | null;
  provenance: unknown;
}

type Item = { slot?: unknown; ext?: unknown; storageKey?: unknown };

function itemsOf(provenance: unknown): Item[] {
  const items = (provenance as { items?: unknown } | null)?.items;
  return Array.isArray(items) ? (items as Item[]) : [];
}

export function imageUsable(row: ImageRowLike, variant?: string): boolean {
  if (row.kind !== "image" || !row.storageKey) return false;
  const items = itemsOf(row.provenance);
  const ok = (row.status === "ready" && items.length === 0) || row.adopted;
  if (!ok) return false;
  if (variant && items.length > 0) return items.some((i) => i.slot === variant && (typeof i.ext === "string" || typeof i.storageKey === "string"));
  return true;
}

/**
 * 能用的图的文件位置(存储键):图组按 variant 找那一张,没指定时取第一张;单张图就是它自己。
 * 不能用(imageUsable 不过)时为 null。画面与视频显示首帧口上的图时用。
 */
export function imageStorageKey(row: ImageRowLike, variant?: string): string | null {
  if (!imageUsable(row, variant) || !row.storageKey) return null;
  const items = itemsOf(row.provenance);
  if (items.length === 0) return row.storageKey;
  const item = (variant ? items.find((i) => i.slot === variant) : undefined) ?? items[0]!;
  if (typeof item.storageKey === "string") return item.storageKey;
  return typeof item.slot === "string" && typeof item.ext === "string" ? `${row.storageKey}/${item.slot}.${item.ext}` : null;
}

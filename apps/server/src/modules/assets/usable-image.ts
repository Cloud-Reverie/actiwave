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

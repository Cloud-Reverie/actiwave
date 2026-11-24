/**
 * 封面基线色板（ADR-053 T7）：浏览器用 canvas 读封面缩略图取主色，作为 AI 生成主题的参考。
 * 服务端不新增图像依赖。跨域图片不可读（canvas 被污染）时返回空数组，生成照常进行。
 */

const SIZE = 48;
/** 每通道保留 4 位，合并相近色 */
const bucketOf = (r: number, g: number, b: number) => ((r >> 4) << 8) | ((g >> 4) << 4) | (b >> 4);
const hex = (n: number) => n.toString(16).padStart(2, "0");

function loadImage(url: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = "anonymous";
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error("封面加载失败"));
    img.src = url;
  });
}

/** 像素 → 至多 count 个代表色（按占比从高到低，彼此差异足够大） */
export function paletteFromPixels(data: Uint8ClampedArray, count = 5): string[] {
  const buckets = new Map<number, { n: number; r: number; g: number; b: number }>();
  for (let i = 0; i < data.length; i += 4) {
    if (data[i + 3]! < 128) continue;
    const r = data[i]!, g = data[i + 1]!, b = data[i + 2]!;
    const key = bucketOf(r, g, b);
    const cur = buckets.get(key) ?? { n: 0, r: 0, g: 0, b: 0 };
    cur.n++;
    cur.r += r;
    cur.g += g;
    cur.b += b;
    buckets.set(key, cur);
  }
  const ranked = [...buckets.values()]
    .map((x) => ({ n: x.n, rgb: [x.r / x.n, x.g / x.n, x.b / x.n].map(Math.round) as [number, number, number] }))
    .sort((a, b) => b.n - a.n);
  const picked: [number, number, number][] = [];
  for (const { rgb } of ranked) {
    // 与已选颜色的欧氏距离足够大才收（避免五个几乎一样的灰）
    if (picked.every((p) => Math.hypot(p[0] - rgb[0], p[1] - rgb[1], p[2] - rgb[2]) > 48)) picked.push(rgb);
    if (picked.length === count) break;
  }
  return picked.map(([r, g, b]) => `#${hex(r)}${hex(g)}${hex(b)}`);
}

export async function coverPalette(url: string, count = 5): Promise<string[]> {
  try {
    const img = await loadImage(url);
    const canvas = document.createElement("canvas");
    canvas.width = SIZE;
    canvas.height = SIZE;
    const ctx = canvas.getContext("2d", { willReadFrequently: true });
    if (!ctx) return [];
    ctx.drawImage(img, 0, 0, SIZE, SIZE);
    return paletteFromPixels(ctx.getImageData(0, 0, SIZE, SIZE).data, count);
  } catch {
    return [];
  }
}

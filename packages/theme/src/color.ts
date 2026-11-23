/**
 * 颜色工具：sRGB 十六进制 ↔ OKLCH、WCAG 对比度、按对比度修正。
 * 自写约百行，不引入颜色库（改造方案 §2.2）。OKLab 矩阵取自 Björn Ottosson 的定义。
 */

export interface Oklch {
  /** 亮度 0–1 */
  l: number;
  /** 彩度，sRGB 内约 0–0.37 */
  c: number;
  /** 色相 0–360 */
  h: number;
}

type Rgb = [number, number, number];

const HEX = /^#?([0-9a-f]{6})$/i;

export function isHex(value: unknown): value is string {
  return typeof value === "string" && HEX.test(value);
}

function parse(hex: string): Rgb {
  const m = HEX.exec(hex);
  if (!m) throw new Error(`invalid hex color: ${hex}`);
  const n = Number.parseInt(m[1]!, 16);
  return [(n >> 16) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
}

function format([r, g, b]: Rgb): string {
  const to = (v: number) =>
    Math.round(Math.min(1, Math.max(0, v)) * 255)
      .toString(16)
      .padStart(2, "0");
  return `#${to(r)}${to(g)}${to(b)}`;
}

const toLinear = (v: number) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
const toGamma = (v: number) => (v <= 0.0031308 ? 12.92 * v : 1.055 * v ** (1 / 2.4) - 0.055);

function linearToOklab([r, g, b]: Rgb): Rgb {
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  return [
    0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
    1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
    0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s,
  ];
}

function oklabToLinear([L, a, b]: Rgb): Rgb {
  const l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const m = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const s = (L - 0.0894841775 * a - 1.291485548 * b) ** 3;
  return [
    4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
    -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
    -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s,
  ];
}

export function toOklch(hex: string): Oklch {
  const [L, a, b] = linearToOklab(parse(hex).map(toLinear) as Rgb);
  const c = Math.hypot(a, b);
  const h = c < 1e-4 ? 0 : ((Math.atan2(b, a) * 180) / Math.PI + 360) % 360;
  return { l: L, c, h };
}

const inGamut = (rgb: Rgb) => rgb.every((v) => v >= -1e-4 && v <= 1 + 1e-4);

/** OKLCH → 十六进制；超出 sRGB 时保持亮度与色相、降低彩度（二分） */
export function fromOklch({ l, c, h }: Oklch): string {
  const L = Math.min(1, Math.max(0, l));
  const rad = (h * Math.PI) / 180;
  const lin = (chroma: number) => oklabToLinear([L, chroma * Math.cos(rad), chroma * Math.sin(rad)]);
  let rgb = lin(c);
  if (!inGamut(rgb)) {
    let lo = 0;
    let hi = c;
    for (let i = 0; i < 24; i++) {
      const mid = (lo + hi) / 2;
      if (inGamut(lin(mid))) lo = mid;
      else hi = mid;
    }
    rgb = lin(lo);
  }
  return format(rgb.map((v) => toGamma(Math.min(1, Math.max(0, v)))) as Rgb);
}

/** 在 OKLCH 里改亮度 / 彩度 / 色相 */
export function adjust(hex: string, change: Partial<Oklch> | ((c: Oklch) => Partial<Oklch>)): string {
  const base = toOklch(hex);
  const delta = typeof change === "function" ? change(base) : change;
  return fromOklch({ ...base, ...delta });
}

/** sRGB 线性插值（与 CSS color-mix(in srgb) 一致）；t = 0 取 a，t = 1 取 b */
export function mix(a: string, b: string, t: number): string {
  const x = parse(a);
  const y = parse(b);
  return format([0, 1, 2].map((i) => x[i]! + (y[i]! - x[i]!) * t) as Rgb);
}

/** 带透明度的写法，供 CSS 使用 */
export function alpha(hex: string, a: number): string {
  const n = Math.round(Math.min(1, Math.max(0, a)) * 255);
  return `${hex}${n.toString(16).padStart(2, "0")}`;
}

/** WCAG 2 相对亮度 */
export function luminance(hex: string): number {
  const [r, g, b] = parse(hex).map(toLinear) as Rgb;
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/** WCAG 2 对比度，1–21 */
export function contrast(a: string, b: string): number {
  const x = luminance(a);
  const y = luminance(b);
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
}

/**
 * 让前景对背景达到最低对比度：沿远离背景的亮度方向逐步调整，色相不变。
 * 一个方向到头仍不够时改走另一方向；都不够则返回纯黑或纯白中对比更高者。
 */
export function ensureContrast(fg: string, bg: string, min = 4.5): string {
  if (contrast(fg, bg) >= min) return fg;
  const base = toOklch(fg);
  const darker = luminance(bg) > 0.18;
  for (const dir of darker ? [-1, 1] : [1, -1]) {
    for (let step = 1; step <= 100; step++) {
      const candidate = fromOklch({ ...base, l: base.l + (dir * step) / 100 });
      if (contrast(candidate, bg) >= min) return candidate;
      if (base.l + (dir * step) / 100 <= 0 || base.l + (dir * step) / 100 >= 1) break;
    }
  }
  return contrast("#000000", bg) >= contrast("#ffffff", bg) ? "#000000" : "#ffffff";
}

/** 两个色相的最小夹角，0–180 */
export function hueDistance(a: number, b: number): number {
  const d = Math.abs(a - b) % 360;
  return d > 180 ? 360 - d : d;
}

/**
 * 长卷形状几何（规格 §3.2、§4.1）：画框、名牌、结局章、当前标记的 SVG 路径。
 * 只产出路径字符串，不含颜色；颜色由组件读 --sc-* 变量。
 */

const r1 = (n: number) => Math.round(n * 10) / 10;

export interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}

export const inset = (b: Box, d: number): Box => ({ x: b.x + d, y: b.y + d, w: Math.max(0, b.w - 2 * d), h: Math.max(0, b.h - 2 * d) });

export function roundRect({ x, y, w, h }: Box, radius: number): string {
  const r = Math.max(0, Math.min(radius, w / 2, h / 2));
  if (r === 0) return `M${r1(x)},${r1(y)}h${r1(w)}v${r1(h)}h${r1(-w)}Z`;
  return (
    `M${r1(x + r)},${r1(y)}H${r1(x + w - r)}A${r1(r)},${r1(r)} 0 0 1 ${r1(x + w)},${r1(y + r)}` +
    `V${r1(y + h - r)}A${r1(r)},${r1(r)} 0 0 1 ${r1(x + w - r)},${r1(y + h)}` +
    `H${r1(x + r)}A${r1(r)},${r1(r)} 0 0 1 ${r1(x)},${r1(y + h - r)}` +
    `V${r1(y + r)}A${r1(r)},${r1(r)} 0 0 1 ${r1(x + r)},${r1(y)}Z`
  );
}

function chamfer({ x, y, w, h }: Box, c: number): string {
  const k = Math.max(0, Math.min(c, w / 3, h / 3));
  return `M${r1(x + k)},${r1(y)}H${r1(x + w - k)}L${r1(x + w)},${r1(y + k)}V${r1(y + h - k)}L${r1(x + w - k)},${r1(y + h)}H${r1(x + k)}L${r1(x)},${r1(y + h - k)}V${r1(y + k)}Z`;
}

function stepped({ x, y, w, h }: Box, s: number): string {
  const k = Math.max(0, Math.min(s, w / 4, h / 4));
  return (
    `M${r1(x + 2 * k)},${r1(y)}H${r1(x + w - 2 * k)}v${r1(k)}h${r1(k)}v${r1(k)}h${r1(k)}` +
    `V${r1(y + h - 2 * k)}h${r1(-k)}v${r1(k)}h${r1(-k)}v${r1(k)}` +
    `H${r1(x + 2 * k)}v${r1(-k)}h${r1(-k)}v${r1(-k)}h${r1(-k)}` +
    `V${r1(y + 2 * k)}h${r1(k)}v${r1(-k)}h${r1(k)}Z`
  );
}

/** 拱形：顶边为椭圆弧 */
function arch({ x, y, w, h }: Box, rise: number): string {
  const ry = Math.max(0, Math.min(rise, h * 0.45));
  return `M${r1(x)},${r1(y + h)}V${r1(y + ry)}A${r1(w / 2)},${r1(ry)} 0 0 1 ${r1(x + w)},${r1(y + ry)}V${r1(y + h)}Z`;
}

/** 尖拱：两段圆弧在顶部中点相交 */
function pointed({ x, y, w, h }: Box, rise: number): string {
  const ry = Math.max(0, Math.min(rise, h * 0.5));
  const r = w * 0.8;
  return `M${r1(x)},${r1(y + h)}V${r1(y + ry)}A${r1(r)},${r1(r)} 0 0 1 ${r1(x + w / 2)},${r1(y)}A${r1(r)},${r1(r)} 0 0 1 ${r1(x + w)},${r1(y + ry)}V${r1(y + h)}Z`;
}

function ellipse({ x, y, w, h }: Box): string {
  const rx = w / 2;
  const ry = h / 2;
  return `M${r1(x)},${r1(y + ry)}A${r1(rx)},${r1(ry)} 0 1 1 ${r1(x + w)},${r1(y + ry)}A${r1(rx)},${r1(ry)} 0 1 1 ${r1(x)},${r1(y + ry)}Z`;
}

/**
 * 画框外形。`layer` 为由外到内的层（0 外框、1 衬边、2 内衬、3 图片），
 * 内层按外框比例缩小圆角，凌波的四层圆角为 14 / 12.5 / 10 / 9。
 */
export function framePath(kind: string, box: Box, layer: 0 | 1 | 2 | 3 = 0): string {
  const d = [0, 1.5, 4, 5][layer]!;
  const b = inset(box, d);
  const scale = Math.min(box.w / 160, box.h / 100);
  switch (kind) {
    case "chamfer":
      return chamfer(b, (12 - d * 0.6) * scale);
    case "hairline":
      return roundRect(b, 1.5);
    case "glow":
      return roundRect(b, Math.max(2, 8 - d) * scale);
    case "arch":
      return arch(b, (30 - d) * scale);
    case "pointed":
      return pointed(b, (34 - d) * scale);
    case "oval":
      return ellipse(b);
    case "stepped":
      return stepped(b, Math.max(2, 6 - d * 0.5) * scale);
    case "rounded":
    default:
      return roundRect(b, [14, 12.5, 10, 9][layer]! * scale);
  }
}

/** 名牌外形：以上沿中点 (cx, y) 为锚，宽 w、高 h */
export function plaquePath(kind: string, cx: number, y: number, w: number, h: number): string {
  const x = cx - w / 2;
  const b = { x, y, w, h };
  const n = h * 0.32;
  switch (kind) {
    case "swallowtail":
      return `M${r1(x)},${r1(y)}H${r1(x + w)}L${r1(x + w - n)},${r1(y + h / 2)}L${r1(x + w)},${r1(y + h)}H${r1(x)}L${r1(x + n)},${r1(y + h / 2)}Z`;
    case "seal":
      return roundRect(b, 3);
    case "terminal":
      return roundRect(b, 2);
    case "cartouche":
      return roundRect(b, h / 2);
    case "ribbon":
      return `M${r1(x)},${r1(y)}H${r1(x + w)}l${r1(-n)},${r1(h / 2)}l${r1(n)},${r1(h / 2)}H${r1(x)}l${r1(n)},${r1(-h / 2)}Z`;
    case "plank":
      return roundRect(b, 4);
    case "bar":
      return `M${r1(x)},${r1(y)}H${r1(x + w)}M${r1(x)},${r1(y + h)}H${r1(x + w)}`;
    case "notched": {
      // 四角内凹的双线铭框：外框与内框同向，填充时两层同色，描边出两道线
      const k = Math.max(2.5, h * 0.1);
      return notchedRect(b, h * 0.24) + notchedRect({ x: x + k, y: y + k, w: w - k * 2, h: h - k * 2 }, h * 0.2);
    }
    case "capsule":
    default:
      return roundRect(b, h / 2);
  }
}

/** 四角向内凹成四分之一圆的矩形（notched 名牌） */
function notchedRect({ x, y, w, h }: Box, n: number): string {
  const c = Math.min(n, w / 2, h / 2);
  const a = `A${r1(c)},${r1(c)} 0 0 0 `;
  return (
    `M${r1(x + c)},${r1(y)}H${r1(x + w - c)}${a}${r1(x + w)},${r1(y + c)}V${r1(y + h - c)}${a}${r1(x + w - c)},${r1(y + h)}` +
    `H${r1(x + c)}${a}${r1(x)},${r1(y + h - c)}V${r1(y + c)}${a}${r1(x + c)},${r1(y)}Z`
  );
}

/** 菱形（拍点、端口、条件闸）：中心 (x, y)，对角线长 size */
export function diamond(x: number, y: number, size: number): string {
  const s = size / 2;
  return `M${r1(x)},${r1(y - s)}L${r1(x + s)},${r1(y)}L${r1(x)},${r1(y + s)}L${r1(x - s)},${r1(y)}Z`;
}

export function hexagon(cx: number, cy: number, r: number): string {
  const pts = Array.from({ length: 6 }, (_, i) => {
    const a = (Math.PI / 3) * i - Math.PI / 2;
    return `${r1(cx + r * Math.cos(a))},${r1(cy + r * Math.sin(a))}`;
  });
  return `M${pts.join("L")}Z`;
}

/** 播放三角（结局章中心、开始点） */
export function playTriangle(cx: number, cy: number, size: number): string {
  const h = size;
  const w = size * 0.9;
  return `M${r1(cx - w * 0.4)},${r1(cy - h / 2)}L${r1(cx + w * 0.6)},${r1(cy)}L${r1(cx - w * 0.4)},${r1(cy + h / 2)}Z`;
}

/** 「起浪」图形：两道浪线（当前标记 logo 与长卷标题共用） */
export function waveGlyph(x: number, y: number, w: number): string {
  const s = w / 20;
  const p = (a: number, b: number) => `${r1(x + a * s)},${r1(y + b * s)}`;
  return `M${p(0, 6)}C${p(4, 0)} ${p(7, 0)} ${p(10, 5)}S${p(16, 10)} ${p(20, 3)}M${p(0, 12)}C${p(4, 7)} ${p(7, 7)} ${p(10, 11)}S${p(16, 15)} ${p(20, 9)}`;
}

/** 回纹小环：中心 (x, y)，沿水平 / 竖直方向 */
export function meanderGlyph(x: number, y: number, vertical: boolean): string {
  const raw: [number, number][] = [
    [-9, 0],
    [-4, 0],
    [-4, -6],
    [4, -6],
    [4, 0],
    [0, 0],
    [0, -3],
  ];
  const pts = raw.map(([a, b]) => (vertical ? [x - b, y + a] : [x + a, y + b]) as [number, number]);
  const tail = vertical ? `M${r1(x)},${r1(y + 4)}V${r1(y + 9)}` : `M${r1(x + 4)},${r1(y)}H${r1(x + 9)}`;
  return `M${pts.map(([a, b]) => `${r1(a)},${r1(b)}`).join("L")}${tail}`;
}

/** 折线（像素风轨道用直角，不倒圆） */
export function polyline(points: { x: number; y: number }[]): string {
  return points.map((p, i) => `${i ? "L" : "M"}${r1(p.x)},${r1(p.y)}`).join("");
}

/** 估算文字宽度：中日韩 1em，其余 0.58em */
export function textWidth(text: string, size: number): number {
  let w = 0;
  for (const ch of text) w += /[⺀-￿]/.test(ch) ? size : size * 0.58;
  return w;
}

/** 按宽度截断，超出加省略号 */
export function fitText(text: string, maxWidth: number, size: number): string {
  if (textWidth(text, size) <= maxWidth) return text;
  let out = "";
  for (const ch of text) {
    if (textWidth(out + ch + "…", size) > maxWidth) break;
    out += ch;
  }
  return out + "…";
}

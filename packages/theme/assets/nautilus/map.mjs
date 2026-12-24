/**
 * 鹦鹉螺纹样包的航海图底图(章节路线的地图式选路页用,ADR-097)。只画海岸线、经纬网、罗盘与海域名,不画国界。
 * 海岸线取自 Natural Earth 1:50m land(公有领域),经 world-atlas 转成 TopoJSON;字体 Noto Serif SC、EB Garamond(OFL),画进图里。
 *
 * 重新出图:在一个临时目录里 `npm i world-atlas@2 topojson-client@3 playwright`,然后
 *   node <本文件> <临时目录> <输出目录>
 * 得到 zh.png、en.png(2560×1440),再转 WebP(质量 82)。改了图按 P-121 升纹样包版本。
 */
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join, resolve } from "node:path";

const [, , deps, out] = process.argv;
const require = createRequire(join(resolve(deps), "x.js"));
const { feature } = require("topojson-client");
const { chromium } = require("playwright");
const world = JSON.parse(readFileSync(require.resolve("world-atlas/land-50m.json"), "utf8"));

const W = 1280, H = 720;
/** 墨卡托投影:左缘西经 45°,横跨 260°(大西洋到太平洋) */
const K = 4.923, WEST = -45, TOP = 84;
const X = (lon) => (lon - WEST) * K;
const Y = (lat) => (TOP - (Math.log(Math.tan(Math.PI / 4 + (lat * Math.PI) / 360)) * 180) / Math.PI) * K;

const polygons = feature(world, world.objects.land).features.flatMap((f) => (f.geometry.type === "Polygon" ? [f.geometry.coordinates] : f.geometry.coordinates));
/** 跨过 180° 经线的一圈(斐济、楚科奇)接着往外数,不折回来横穿整张图 */
const unwrap = (ring) => {
  let turn = 0;
  return ring.map(([lon, lat], i) => {
    const step = i ? lon - ring[i - 1][0] : 0;
    if (Math.abs(step) > 180) turn -= Math.sign(step) * 360;
    return [lon + turn, lat];
  });
};
/** 内圈(里海)跟着外圈数到同一圈里 */
const align = ([outer, ...holes]) => {
  const west = Math.min(...outer.map(([lon]) => lon));
  return [outer, ...holes.map((ring) => { const turn = Math.ceil((west - ring[0][0]) / 360) * 360; return ring.map(([lon, lat]) => [lon + turn, lat]); })];
};
// 每块陆地画两遍(原位与向东一圈),画幅外的不要;一个像素以内的转折略去
const land = polygons.filter((rings) => rings[0].some(([, lat]) => lat > -60)).map((rings) => align(rings.map(unwrap))).flatMap((rings) => [0, 360].flatMap((shift) => {
  const xs = rings[0].map(([lon]) => X(lon + shift));
  if (Math.max(...xs) < -20 || Math.min(...xs) > W + 20) return [];
  return rings.map((ring) => {
    let px, py;
    const points = ring.flatMap(([lon, lat]) => {
      const x = X(lon + shift), y = Math.min(Y(Math.max(lat, -80)), H + 40);
      if (px !== undefined && Math.abs(x - px) + Math.abs(y - py) < 0.9) return [];
      [px, py] = [x, y];
      return [`${x.toFixed(1)},${y.toFixed(1)}`];
    });
    return points.length > 2 ? `M${points.join("L")}Z` : "";
  });
})).join("");

const line = (d, cls) => `<path d="${d}" class="${cls}"/>`;
let grid = "";
for (let lon = -30; lon <= 210; lon += 30) grid += line(`M${X(lon)},0V${H}`, "gr");
for (const lat of [-45, -30, -15, 15, 30, 45, 60]) grid += line(`M0,${Y(lat)}H${W}`, "gr");
grid += line(`M0,${Y(0)}H${W}`, "eq");
for (const lat of [23.44, -23.44]) grid += line(`M0,${Y(lat)}H${W}`, "tr");

/** 恒向线:从罗盘、从左上另一处发散 */
const rays = (x, y, n) => Array.from({ length: n }, (_, i) => { const a = (i * 2 * Math.PI) / n; return line(`M${x},${y}L${x + 1500 * Math.sin(a)},${y - 1500 * Math.cos(a)}`, "rh"); }).join("");
const cx = X(97), cy = Y(-37);
const rhumbs = rays(cx, cy, 32) + rays(X(-22), Y(4), 16);

const star = (r, q, a0, n) => Array.from({ length: n }, (_, i) => {
  const a = a0 + (i * 2 * Math.PI) / n, b = Math.PI / n;
  const p = (R, t) => `${(R * Math.sin(t)).toFixed(2)},${(-R * Math.cos(t)).toFixed(2)}`;
  return `<path d="M0,0L${p(r, a)}L${p(q, a + b)}Z" fill="#c0a76a"/><path d="M0,0L${p(r, a)}L${p(q, a - b)}Z" fill="#4c4a35"/>`;
}).join("");
const ticks = Array.from({ length: 72 }, (_, i) => {
  const a = (i * Math.PI) / 36, r = i % 6 ? 46 : 43;
  return `<path d="M${(r * Math.sin(a)).toFixed(1)},${(-r * Math.cos(a)).toFixed(1)}L${(49 * Math.sin(a)).toFixed(1)},${(-49 * Math.cos(a)).toFixed(1)}" stroke="#c0a76a" stroke-width=".7" opacity=".7"/>`;
}).join("");
const rose = `<g transform="translate(${cx},${cy}) scale(1.02)" opacity=".72"><circle r="50" fill="#0b1a1c" opacity=".55"/><circle r="50" fill="none" stroke="#c0a76a"/><circle r="38" fill="none" stroke="#c0a76a" stroke-width=".6" opacity=".7"/>${ticks}<g transform="rotate(22.5)" opacity=".6">${star(28, 8, 0, 8)}</g><g opacity=".85">${star(37, 9, Math.PI / 4, 4)}</g>${star(50, 10, 0, 4)}<circle r="4" fill="#0b1a1c" stroke="#c0a76a"/><path d="M-4,-58 L0,-68 L4,-58 L0,-61Z" fill="#c0a76a"/></g>`;

/** 图边的刻度框 */
let frame = "";
for (let i = 0; i < 52; i += 2) frame += `<rect x="${i * 5 * K}" y="11" width="${5 * K}" height="4"/><rect x="${i * 5 * K}" y="705" width="${5 * K}" height="4"/>`;
for (let y = 15, i = 0; y < 705; y += 24.6, i++) if (i % 2 === 0) frame += `<rect x="11" y="${y}" width="4" height="${Math.min(24.6, 705 - y)}"/><rect x="1265" y="${y}" width="4" height="${Math.min(24.6, 705 - y)}"/>`;

/** 沿岸的水深线 */
const shore = [[17, 0.1], [11, 0.15], [6, 0.24]].map(([w, o]) => `<use href="#land" fill="none" stroke="#7fc0b8" stroke-opacity="${o}" stroke-width="${w}" stroke-linejoin="round"/><use href="#land" fill="none" stroke="#123439" stroke-width="${w - 1.3}" stroke-linejoin="round"/>`).join("");

const SEAS = {
  zh: [["太 平 洋", 172, 12, 21, -6, 12], ["印 度 洋", 72, -17, 20, 0, 14], ["大 西 洋", -31, 20, 15, -68, 8], ["地中海", 18.5, 34.2, 8.5, 8, 3], ["南海", 114.5, 15, 9, 0, 3], ["阿拉伯海", 64, 16, 10, 0, 3]],
  en: [["Pacific Ocean", 172, 12, 21, -6, 5], ["Indian Ocean", 72, -17, 20, 0, 5], ["Atlantic Ocean", -31, 20, 15, -68, 3], ["Mediterranean", 18.5, 34.2, 8, 8, 0.6], ["South China", 114, 16, 7.5, 0, 0.4], ["Sea", 114, 13.8, 7.5, 0, 0.4], ["Arabian Sea", 64, 16, 10, 0, 1]],
};
const FONT = { zh: "'Noto Serif SC',serif", en: "'EB Garamond',serif" };

const svg = (lang) => `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}"><defs>
<path id="land" d="${land}"/><clipPath id="lc"><use href="#land"/></clipPath>
<radialGradient id="sea" cx=".62" cy=".42" r=".85"><stop offset="0" stop-color="#174246"/><stop offset=".45" stop-color="#113136"/><stop offset="1" stop-color="#091a1d"/></radialGradient>
<radialGradient id="vg" cx=".5" cy=".5" r=".74"><stop offset=".55" stop-color="#030a0c" stop-opacity="0"/><stop offset="1" stop-color="#030a0c" stop-opacity=".78"/></radialGradient>
<filter id="paper" x="0" y="0" width="100%" height="100%"><feTurbulence type="fractalNoise" baseFrequency=".012 .02" numOctaves="5" seed="8"/><feColorMatrix values="0 0 0 0 .55  0 0 0 0 .74  0 0 0 0 .7  0 0 0 .9 -.36"/></filter>
<filter id="grain" x="0" y="0" width="100%" height="100%"><feTurbulence type="fractalNoise" baseFrequency=".8" numOctaves="2" seed="3"/><feColorMatrix values="0 0 0 0 .8  0 0 0 0 .85  0 0 0 0 .75  0 0 0 .5 -.2"/></filter>
<filter id="fib" x="0" y="0" width="100%" height="100%"><feTurbulence type="fractalNoise" baseFrequency=".05 .35" numOctaves="3" seed="5"/><feColorMatrix values="0 0 0 0 .85  0 0 0 0 .76  0 0 0 0 .5  0 0 0 .9 -.42"/></filter>
<filter id="sh" x="-5%" y="-5%" width="110%" height="110%"><feGaussianBlur stdDeviation="9"/></filter>
<linearGradient id="ld" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#3a3f2b"/><stop offset=".5" stop-color="#2f3627"/><stop offset="1" stop-color="#232b22"/></linearGradient>
<style>.gr,.eq,.tr,.rh{stroke:#c0a76a;fill:none}.gr{stroke-width:.5;opacity:.16}.eq{stroke-width:.9;opacity:.3}.tr{stroke-width:.6;stroke-dasharray:5 5;opacity:.2}.rh{stroke-width:.45;opacity:.1}.sea{fill:#9cc4b8;opacity:.5;font-family:${FONT[lang]};font-style:italic}</style></defs>
<rect width="${W}" height="${H}" fill="url(#sea)"/><rect width="${W}" height="${H}" filter="url(#paper)" opacity=".22"/>
<use href="#land" fill="#04100f" opacity=".7" filter="url(#sh)" transform="translate(3,7)"/>
${shore}${grid}${rhumbs}
<use href="#land" fill="url(#ld)"/><g clip-path="url(#lc)"><rect width="${W}" height="${H}" filter="url(#fib)" opacity=".1"/>${grid}</g>
<use href="#land" fill="none" stroke="#c0a76a" stroke-opacity=".62" stroke-linejoin="round"/>
${SEAS[lang].map(([t, lon, lat, size, rot, gap]) => `<text transform="translate(${X(lon)},${Y(lat)}) rotate(${rot})" font-size="${size}" letter-spacing="${gap}" text-anchor="middle" class="sea">${t}</text>`).join("")}
${rose}<rect width="${W}" height="${H}" filter="url(#grain)" opacity=".16"/><rect width="${W}" height="${H}" fill="url(#vg)"/>
<g fill="none" stroke="#c0a76a"><rect x="9" y="9" width="1262" height="702" stroke-width="1.2" opacity=".6"/><rect x="17" y="17" width="1246" height="686" stroke-width=".7" opacity=".45"/></g><g fill="#c0a76a" opacity=".38">${frame}</g></svg>`;

const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: W, height: H }, deviceScaleFactor: 2 });
for (const lang of ["zh", "en"]) {
  await page.setContent(`<link href="https://fonts.googleapis.com/css2?family=Noto+Serif+SC:wght@400&family=EB+Garamond:ital@0;1&display=swap" rel="stylesheet"><body style="margin:0;background:#000">${svg(lang)}`, { waitUntil: "networkidle" });
  await page.evaluate(() => document.fonts.ready);
  await page.screenshot({ path: join(resolve(out), `${lang}.png`) });
}
await browser.close();

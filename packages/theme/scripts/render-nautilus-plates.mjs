#!/usr/bin/env node
/**
 * 鹦鹉螺铭牌位图（ADR-072 补充）：用 SVG 光照滤镜把矢量花纹渲染成铸铜件（浮雕、高光、铜锈、磨损），
 * Chromium 截图成透明底 PNG，再压成 WebP。素材不跟色板变色：这套颜色就是鹦鹉螺的旧金、深青与海青。
 *
 *   node packages/theme/scripts/render-nautilus-plates.mjs <输出目录>
 *
 * 需要 Playwright（云端容器预装）；WebP 由 Chromium 的 canvas 编码（质量 0.9，带透明）。画布 760 × 160：两端各 80 是端饰，铭牌本体 600 × 152；
 * 九宫格切片左右 132（端饰加内凹角，切在弧线之外）、上下 78（中间留 4 像素竖向拉伸）。
 */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const { chromium } = require("playwright");

const out = process.argv[2];
if (!out) throw new Error("用法：render-nautilus-plates.mjs <输出目录>");
mkdirSync(out, { recursive: true });

const W = 760;
const H = 160;
const CAP = 80;

/** 四角内凹的矩形 */
function notched(x, y, w, h, n) {
  const a = `A${n},${n} 0 0 0 `;
  return `M${x + n},${y}H${x + w - n}${a}${x + w},${y + n}V${y + h - n}${a}${x + w - n},${y + h}H${x + n}${a}${x},${y + h - n}V${y + n}${a}${x + n},${y}Z`;
}
const lozenge = (x, y, s) => `M${x},${y - s / 2}L${x + s / 2},${y}L${x},${y + s / 2}L${x - s / 2},${y}Z`;
const circle = (x, y, r) => `M${x - r},${y}a${r},${r} 0 1 0 ${2 * r},0a${r},${r} 0 1 0 ${-2 * r},0Z`;

/** 左端饰（原点在铭牌左端中点，向左展开），按 26 高的设计放大 */
function capPaths(k) {
  const s = (d) => d.replace(/-?\d+(\.\d+)?/g, (v) => String(Math.round(parseFloat(v) * k * 100) / 100));
  return {
    strokes: [
      // 外圈大 C 形卷草、内圈小卷、叶形回勾
      [s("M0,-11C-6.2,-11 -9.4,-7.2 -8.4,-3.4C-7.7,-0.8 -4.7,-1 -4.9,-3.1"), 1.5],
      [s("M0,11C-6.2,11 -9.4,7.2 -8.4,3.4C-7.7,0.8 -4.7,1 -4.9,3.1"), 1.5],
      [s("M0,-6C-2.8,-6 -3.6,-3.8 -2.7,-2.4M0,6C-2.8,6 -3.6,3.8 -2.7,2.4"), 1.1],
      [s("M-8.4,-3.4C-10.8,-4.4 -12.2,-6.8 -11,-9.2M-8.4,3.4C-10.8,4.4 -12.2,6.8 -11,9.2"), 0.9],
      [s("M-7.5,0H-10"), 1.4],
    ],
    fills: [s(circle(-9.2, -7.6, 1.1) + circle(-9.2, 7.6, 1.1) + circle(-11, -9.6, 0.8) + circle(-11, 9.6, 0.8)), s(lozenge(-13, 0, 7))],
    gem: s(lozenge(-13, 0, 2.6)),
  };
}

function svg(active) {
  // 端饰比名牌放大得少一点，菱形饰钉才落在 80 宽的端饰区里
  const k = H / 26;
  const cap = capPaths(4.7);
  const capGroup = (flip) => `<g transform="translate(${flip ? W - CAP : CAP},${H / 2}) scale(${flip ? -1 : 1},1)">
      ${cap.strokes.map(([d, w]) => `<path d="${d}" fill="none" stroke="#fff" stroke-width="${w * 5.4}" stroke-linecap="round"/>`).join("")}
      ${cap.fills.map((d) => `<path d="${d}" fill="#fff"/>`).join("")}
    </g>`;
  const outer = notched(CAP, 4, W - CAP * 2, H - 8, 38);
  // 铜带中间一道刻槽：带子分成外宽内窄两圈
  const grooveA = notched(CAP + 9, 13, W - CAP * 2 - 18, H - 26, 33);
  const grooveB = notched(CAP + 11, 15, W - CAP * 2 - 22, H - 30, 32);
  const inner = notched(CAP + 15, 19, W - CAP * 2 - 30, H - 38, 30);
  const bead = notched(CAP + 21, 25, W - CAP * 2 - 42, H - 50, 26);
  // 铜带上的饰钉：沿上下边等距一排（九宫格上下边按 round 平铺）
  let studs = "";
  for (let x = 140; x <= W - 140; x += 26) studs += circle(x, 8.5, 2.6) + circle(x, H - 8.5, 2.6);
  // 四个内凹角上的小花
  // 四个内凹角里各一朵小花，花心落在凹弧的圆心附近，把角填满
  const rosette = (x, y) => circle(x, y, 5.5) + [45, 135, 225, 315].map((a) => {
    const r = (a * Math.PI) / 180;
    return circle(x + Math.cos(r) * 9, y + Math.sin(r) * 9, 3);
  }).join("");
  const rosettes = rosette(CAP + 15, 19) + rosette(W - CAP - 15, 19) + rosette(CAP + 15, H - 19) + rosette(W - CAP - 15, H - 19);
  const panelA = active ? "#3f8c86" : "#22403f";
  const panelB = active ? "#1d4c49" : "#122626";
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">
  <defs>
    <linearGradient id="panel" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0" stop-color="${panelA}"/><stop offset="0.55" stop-color="${panelB}"/><stop offset="1" stop-color="${active ? "#163c3a" : "#0a1617"}"/>
    </linearGradient>
    <filter id="grain" x="0" y="0" width="100%" height="100%">
      <feTurbulence type="fractalNoise" baseFrequency="0.9" numOctaves="2" seed="3" result="n"/>
      <feColorMatrix in="n" type="matrix" values="0 0 0 0 0  0 0 0 0 0  0 0 0 0 0  0 0 0 0.16 0" result="g"/>
      <feComposite in="g" in2="SourceGraphic" operator="in" result="gi"/>
      <feMerge><feMergeNode in="SourceGraphic"/><feMergeNode in="gi"/></feMerge>
    </filter>
    <filter id="metal" x="-5%" y="-20%" width="110%" height="140%" color-interpolation-filters="sRGB">
      <feGaussianBlur in="SourceAlpha" stdDeviation="2.4" result="h"/>
      <feDiffuseLighting in="h" surfaceScale="6" diffuseConstant="1.15" lighting-color="#ffffff" result="diff">
        <feDistantLight azimuth="240" elevation="48"/>
      </feDiffuseLighting>
      <feSpecularLighting in="h" surfaceScale="6" specularConstant="0.9" specularExponent="22" lighting-color="#fff1c8" result="spec">
        <feDistantLight azimuth="240" elevation="40"/>
      </feSpecularLighting>
      <feFlood flood-color="#8a7444" result="bronze"/>
      <feComposite in="bronze" in2="diff" operator="arithmetic" k1="1.25" k2="0" k3="0" k4="0" result="lit"/>
      <!-- 铜锈：低频噪声取一部分，偏铜绿，只落在低处（模糊高度图的反相） -->
      <feTurbulence type="fractalNoise" baseFrequency="0.045" numOctaves="3" seed="11" result="pn"/>
      <feColorMatrix in="pn" type="matrix" values="0 0 0 0 0.25  0 0 0 0 0.4  0 0 0 0 0.34  0 0 0 3.2 -1.35" result="patina"/>
      <feComposite in="patina" in2="h" operator="out" result="patinaLow"/>
      <feComposite in="patinaLow" in2="lit" operator="atop" result="aged"/>
      <!-- 磨损的细颗粒 -->
      <feTurbulence type="fractalNoise" baseFrequency="0.8" numOctaves="2" seed="5" result="fn"/>
      <feColorMatrix in="fn" type="matrix" values="0 0 0 0 0  0 0 0 0 0  0 0 0 0 0  0 0 0 0.35 0" result="grit"/>
      <feComposite in="grit" in2="aged" operator="atop" result="gritty"/>
      <feComposite in="spec" in2="SourceAlpha" operator="in" result="shine"/>
      <feComposite in="gritty" in2="shine" operator="arithmetic" k1="0" k2="1" k3="0.85" k4="0" result="metal"/>
      <feComposite in="metal" in2="SourceAlpha" operator="in" result="cut"/>
      <feDropShadow dx="0" dy="3" stdDeviation="3" flood-color="#000" flood-opacity="0.75"/>
    </filter>
  </defs>
  <!-- 面板 -->
  <path d="${inner}" fill="url(#panel)" filter="url(#grain)"/>
  ${active ? `<path d="${inner}" fill="none" stroke="#9fe0d8" stroke-opacity="0.35" stroke-width="6" filter="blur(4px)"/>` : ""}
  <!-- 铜件：外框铜带（外框减内框）、内圈珠线、饰钉、角花、两端端饰 -->
  <g filter="url(#metal)">
    <path d="${outer}${grooveA}" fill="#fff" fill-rule="evenodd"/>
    <path d="${grooveB}${inner}" fill="#fff" fill-rule="evenodd"/>
    <path d="${bead}" fill="none" stroke="#fff" stroke-width="2.6"/>
    ${capGroup(false)}
    ${capGroup(true)}
  </g>
  <!-- 饰钉与角花单独一层，压在铜带上才有自己的起伏 -->
  <g filter="url(#metal)"><path d="${studs}${rosettes}" fill="#fff"/></g>
</svg>`;
}

const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: W, height: H }, deviceScaleFactor: 1 });
for (const [name, active] of [["normal", false], ["active", true]]) {
  await page.setContent(`<html><body style="margin:0;background:transparent">${svg(active)}</body></html>`);
  const png = join(tmpdir(), `nautilus-plate-${name}.png`);
  await page.screenshot({ path: png, omitBackground: true, clip: { x: 0, y: 0, width: W, height: H } });
  const b64 = readFileSync(png).toString("base64");
  const webp = await page.evaluate(async (src) => {
    const img = new Image();
    img.src = src;
    await img.decode();
    const c = document.createElement("canvas");
    c.width = img.width;
    c.height = img.height;
    c.getContext("2d").drawImage(img, 0, 0);
    return c.toDataURL("image/webp", 0.9).split(",")[1];
  }, `data:image/png;base64,${b64}`);
  writeFileSync(join(out, `${name}.webp`), Buffer.from(webp, "base64"));
}
await browser.close();

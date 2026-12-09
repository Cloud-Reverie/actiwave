#!/usr/bin/env node
/**
 * 鹦鹉螺主菜单入口图标位图（ADR-072 补充）：双线铜框里的浮雕铜件——剧情回廊是翻开的书、图鉴是鱼、结局收藏是带星的书签。
 * 光照、铜锈与磨损和铭牌（render-nautilus-plates.mjs）同一套滤镜。
 *
 *   node packages/theme/scripts/render-nautilus-icons.mjs <输出目录>
 *
 * 输出 gallery.webp、codex.webp、ending.webp，各 112 × 112（显示 28～40 px，二到三倍清晰度）。
 */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const { chromium } = require("playwright");

const out = process.argv[2];
if (!out) throw new Error("用法：render-nautilus-icons.mjs <输出目录>");
mkdirSync(out, { recursive: true });

const S = 112;
const circle = (x, y, r) => `M${x - r},${y}a${r},${r} 0 1 0 ${2 * r},0a${r},${r} 0 1 0 ${-2 * r},0Z`;
const square = (i) => `M${i},${i}H${S - i}V${S - i}H${i}Z`;

/** 每个图标：body 是铜件剪影（白），grooves 是刻在铜件上的槽线（单独画成暗线加一道下沿高光） */
const ICONS = {
  // 翻开的书：两页向上弯，书脊一道，页面上几行字
  gallery: {
    body: `<path d="M56,36C46,29 32,28 22,31V80C32,77 46,78 56,85C66,78 80,77 90,80V31C80,28 66,29 56,36Z"/>`,
    grooves: `<path d="M56,37V84"/><path d="M29,41C36,39.5 43,40 49,42.5M29,50C36,48.5 43,49 49,51.5M29,59C36,57.5 43,58 49,60.5M29,68C36,66.5 43,67 49,69.5M63,42.5C69,40 76,39.5 83,41M63,51.5C69,49 76,48.5 83,50M63,60.5C69,58 76,57.5 83,59M63,69.5C69,67 76,66.5 83,68"/>`,
  },
  // 鱼：纺锤形身子、尾鳍、背鳍、一只眼、几道鳞线
  codex: {
    body: `<path d="M24,56C34,40 58,38 76,52L90,42V70L76,60C58,74 34,72 24,56Z"/><path d="M44,45C48,36 57,34 63,41Z"/>`,
    grooves: `<path d="M60,46C63,51 63,61 60,66M50,45C53,51 53,61 50,67M76,53V59"/><path d="${circle(35, 53, 2.2)}"/>`,
  },
  // 书签：下端燕尾，中间一颗五角星
  ending: {
    body: `<path d="M38,24H74V88L56,74L38,88Z"/>`,
    grooves: `<path d="M56,38L59.5,48.5H70.5L61.5,55L65,65.5L56,59L47,65.5L50.5,55L41.5,48.5H52.5Z"/><path d="M42,29H70"/>`,
  },
};

const FILTER = `<filter id="metal" x="-10%" y="-10%" width="120%" height="120%" color-interpolation-filters="sRGB">
      <feGaussianBlur in="SourceAlpha" stdDeviation="1.6" result="h"/>
      <feDiffuseLighting in="h" surfaceScale="5" diffuseConstant="1.15" lighting-color="#ffffff" result="diff"><feDistantLight azimuth="240" elevation="48"/></feDiffuseLighting>
      <feSpecularLighting in="h" surfaceScale="5" specularConstant="0.9" specularExponent="22" lighting-color="#fff1c8" result="spec"><feDistantLight azimuth="240" elevation="40"/></feSpecularLighting>
      <feFlood flood-color="#8a7444" result="bronze"/>
      <feComposite in="bronze" in2="diff" operator="arithmetic" k1="1.25" k2="0" k3="0" k4="0" result="lit"/>
      <feTurbulence type="fractalNoise" baseFrequency="0.06" numOctaves="3" seed="11" result="pn"/>
      <feColorMatrix in="pn" type="matrix" values="0 0 0 0 0.25  0 0 0 0 0.4  0 0 0 0 0.34  0 0 0 3.2 -1.35" result="patina"/>
      <feComposite in="patina" in2="h" operator="out" result="patinaLow"/>
      <feComposite in="patinaLow" in2="lit" operator="atop" result="aged"/>
      <feTurbulence type="fractalNoise" baseFrequency="0.8" numOctaves="2" seed="5" result="fn"/>
      <feColorMatrix in="fn" type="matrix" values="0 0 0 0 0  0 0 0 0 0  0 0 0 0 0  0 0 0 0.35 0" result="grit"/>
      <feComposite in="grit" in2="aged" operator="atop" result="gritty"/>
      <feComposite in="spec" in2="SourceAlpha" operator="in" result="shine"/>
      <feComposite in="gritty" in2="shine" operator="arithmetic" k1="0" k2="1" k3="0.85" k4="0" result="metal"/>
      <feComposite in="metal" in2="SourceAlpha" operator="in"/>
      <feDropShadow dx="0" dy="2" stdDeviation="2" flood-color="#000" flood-opacity="0.75"/>
    </filter>`;

function svg({ body, grooves }) {
  const lines = (color, opacity, dy, width) => `<g transform="translate(0,${dy})" fill="none" stroke="${color}" stroke-opacity="${opacity}" stroke-width="${width}" stroke-linecap="round" stroke-linejoin="round">${grooves}</g>`;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${S}" height="${S}" viewBox="0 0 ${S} ${S}">
  <defs>
    <linearGradient id="panel" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#22403f"/><stop offset="1" stop-color="#0a1617"/></linearGradient>
    ${FILTER}
  </defs>
  <path d="${square(10)}" fill="url(#panel)"/>
  <g filter="url(#metal)" fill="#fff">
    <path d="${square(3)}${square(10)}" fill-rule="evenodd"/>
    <path d="${square(14)}" fill="none" stroke="#fff" stroke-width="2"/>
    <path d="${circle(6.5, 6.5, 3.4)}${circle(S - 6.5, 6.5, 3.4)}${circle(6.5, S - 6.5, 3.4)}${circle(S - 6.5, S - 6.5, 3.4)}"/>
    ${body}
  </g>
  ${lines("#f4e2ae", 0.35, 0.9, 1.6)}
  ${lines("#2a1f0c", 0.9, 0, 2)}
</svg>`;
}

const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: S, height: S } });
for (const [name, icon] of Object.entries(ICONS)) {
  const content = svg(icon);
  await page.setContent(`<html><body style="margin:0;background:transparent">${content}</body></html>`);
  const png = join(tmpdir(), `nautilus-icon-${name}.png`);
  await page.screenshot({ path: png, omitBackground: true, clip: { x: 0, y: 0, width: S, height: S } });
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

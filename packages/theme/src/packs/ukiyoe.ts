/**
 * 浮世绘：青海波、霞（横向云带）、题签、普鲁士蓝。
 */
import { definePack } from "../ornaments";
import { circle, upperHalf } from "./geo";
import { ukiyoeStage, ukiyoeAmbient } from "./ukiyoe-stage";

/** 青海波一排：每个波纹 = 上半圆底（遮住后排）+ 三道同心弧 */
function seigaihaRow(y: number, r: number, x0: number, x1: number, offset: number) {
  let fill = "";
  let lines = "";
  for (let x = x0 + offset; x <= x1 + r; x += 2 * r) {
    fill += `${upperHalf(x, y, r)}Z`;
    for (const k of [1, 0.7, 0.4]) lines += upperHalf(x, y, r * k);
  }
  return { fill, lines };
}

const waves = (() => {
  const shapes: { d: string; fill?: "stage-bg"; stroke?: "primary"; width?: number; opacity?: number }[] = [];
  const r = 22;
  for (let i = 0; i < 7; i++) {
    const row = seigaihaRow(590 + i * (r / 2), r, -r, 1200, i % 2 ? r : 0);
    shapes.push({ d: row.fill, fill: "stage-bg", opacity: 0.92 }, { d: row.lines, stroke: "primary", width: 1.2, opacity: 0.2 });
  }
  return shapes;
})();

const kasumi = (x: number, y: number, w: number, h: number) =>
  `M${x + h / 2},${y}H${x + w - h / 2}A${h / 2},${h / 2} 0 0 1 ${x + w - h / 2},${y + h}H${x + h / 2}A${h / 2},${h / 2} 0 0 1 ${x + h / 2},${y}Z`;

export const ukiyoePack = definePack({
  id: "ukiyoe",
  name: "浮世绘",
  // 2：加主题背景（ADR-068）
  version: 2,
  corner: {
    shapes: [
      { d: kasumi(-9, -9, 32, 5) + kasumi(-9, -9, 5, 26), fill: "primary", stroke: "stage-bg", width: 0.8 },
      { d: "M-4,-6.5H20M-6.5,-4V14", stroke: "on-primary", width: 0.6, opacity: 0.6 },
      { d: circle(-6.5, -6.5, 2.6), fill: "accent", stroke: "stage-bg", width: 0.8 },
    ],
  },
  plaques: {
    "ukiyoe-slip": {
      label: "题签",
      base: "plank",
      cap: {
        shapes: [
          { d: "M0,-10H-4V10H0", fill: "plaque-bg", stroke: "plaque-line", width: 1 },
          { d: "M-2,-7V7", stroke: "accent", width: 1.2 },
        ],
      },
    },
  },
  endings: {
    "ukiyoe-seigaiha": {
      label: "青海波",
      core: 9,
      shapes: [
        { d: circle(0, 0, 23), fill: "frame-mat", stroke: "primary", width: 1.4 },
        { d: `${upperHalf(-6, 12, 6)}Z${upperHalf(6, 12, 6)}Z`, fill: "frame-mat" },
        { d: [6, 4, 2].map((k) => upperHalf(-6, 12, k) + upperHalf(6, 12, k)).join(""), stroke: "primary", width: 0.9 },
        { d: `${upperHalf(-12, 18, 6)}Z${upperHalf(0, 18, 6)}Z${upperHalf(12, 18, 6)}Z`, fill: "frame-mat" },
        { d: [6, 4, 2].map((k) => upperHalf(-12, 18, k) + upperHalf(0, 18, k) + upperHalf(12, 18, k)).join(""), stroke: "primary", width: 0.9 },
        { d: circle(0, 0, 20.5), stroke: "primary", width: 0.6, opacity: 0.6 },
      ],
    },
  },
  textures: {
    "ukiyoe-waves": {
      label: "青海波浪带",
      scene: {
        shapes: [
          { d: kasumi(-60, 96, 520, 26) + kasumi(700, 140, 560, 22) + kasumi(180, 176, 380, 16), fill: "primary", opacity: 0.07 },
          { d: kasumi(860, 60, 400, 14), fill: "accent", opacity: 0.06 },
          ...waves,
        ],
      },
    },
  },
  trackMark: {
    shapes: [
      { d: "M-8,3H8", stroke: "stage-bg", width: 6 },
      { d: [6, 4, 2].map((k) => upperHalf(0, 3, k)).join(""), stroke: "primary", width: 1.1 },
    ],
  },
  stage: ukiyoeStage,
  player: { ambient: ukiyoeAmbient },
  // 版画的题签与留白：左栏菜单、无框大字、横排选项，题签按钮，面板用纸笺
  kit: { title: "menu", subtitle: "caption", choices: "row", button: "ukiyoe-slip", panel: "paper", ending: "seal" },
  note: "取江户时代木版画的版面语言。青海波以同心圆弧层叠表现海浪；霞是横向的云带，用来分隔画面、交代远近；名牌取版画角上标题用的题签。19 世纪 30 年代起普及的普鲁士蓝（ベロ藍）是葛饰北斋、歌川广重风景版画的标志色，配朱色落款。全屏页背景取风景版画常见的构图：远山、岸边的松、海上的帆船与低垂的红日，不临摹某一幅作品。",
  sources: [
    "The Metropolitan Museum of Art, Heilbrunn Timeline of Art History: “Art of the Pleasure Quarters and the Ukiyo-e Style”",
    "Library of Congress, “The Floating World of Ukiyo-e: Shadows, Dreams, and Substance”（2001 年展览）",
    "葛饰北斋《富岳三十六景》（约 1830–1832 年，普鲁士蓝的早期大量使用）",
  ],
});

/**
 * 未来科技：HUD 取景角标、刻度、瞄准环、电路走线。
 * 播放器（B4）：竖排菜单、描边字幕、横排选项、终端按钮、取景框面板、菱形信号角标、方角西文字体（Chakra Petch）；
 * 回廊里关键幕是数据塔、过场幕是信标、选项点是六角节点台、结局是星门（future-scenery.ts）。
 */
import { definePack, type OrnamentShape } from "../ornaments";
import { arc, around, circle, line, polar, rect } from "./geo";
import { futureAmbient, futureBlip, futureEndingMotif, futureScenery } from "./future-scenery";
import { futureExit } from "./chapter-exits";
import { futureStage } from "./future-stage";

const reticle: OrnamentShape[] = [
  { d: circle(0, 0, 22), fill: "frame-mat", opacity: 0.85 },
  { d: around(4, (_, a) => arc(22, a + 12, a + 78)), stroke: "primary", width: 1.8 },
  { d: around(4, (_, a) => line([polar(22, a), polar(27, a)])), stroke: "primary", width: 1.4 },
  { d: around(36, (i, a) => (i % 3 ? line([polar(16.5, a), polar(18.5, a)]) : line([polar(15.5, a), polar(19, a)]))), stroke: "exit", width: 0.8 },
  { d: around(4, (_, a) => arc(13, a + 20, a + 70), 45), stroke: "accent", width: 1 },
];

const circuit: OrnamentShape[] = [
  {
    d: "M0,20H40L60,40H110L130,20H160 M140,0V50L120,70V100L140,120 M40,62H70L85,77H100 M18,96H58 M86,0V14L100,28H112",
    stroke: "primary",
    width: 1,
    opacity: 0.14,
  },
  { d: circle(40, 62, 2.6) + circle(100, 77, 2.6) + circle(18, 96, 2.6) + circle(58, 96, 2.6) + circle(112, 28, 2.6), stroke: "primary", width: 1, opacity: 0.22 },
  { d: rect(56, 37, 6, 6) + rect(117, 67, 6, 6), fill: "primary", opacity: 0.18 },
];

export const futurePack = definePack({
  id: "future-tech",
  name: "未来科技",
  // 2：加主题背景（ADR-068）
  // 3：回廊关键幕与结局的窗加大，过场幕改成嵌首帧的全息圆屏（ADR-061 补充，2026-12-02）
  version: 3,
  corner: {
    shapes: [
      { d: "M-6,16V-6H16", stroke: "primary", width: 1.8 },
      { d: "M-2,7V-2H7", stroke: "primary", width: 0.8, opacity: 0.6 },
      { d: rect(-7.5, -7.5, 3, 3), fill: "accent" },
    ],
  },
  crest: {
    shapes: [{ d: "M-14,-4V-1M-7,-4V-1M0,-7V-1M7,-4V-1M14,-4V-1", stroke: "primary", width: 1, opacity: 0.85 }],
  },
  endings: {
    "tech-reticle": { label: "瞄准环", core: 10, shapes: reticle },
  },
  textures: {
    "tech-circuit": { label: "电路走线", tile: { w: 160, h: 120, shapes: circuit } },
  },
  trackMark: {
    shapes: [
      { d: "M-10,0H10", stroke: "stage-bg", width: 7 },
      { d: "M-8,-4L-4,0L-8,4M-2,-4L2,0L-2,4M4,-4L8,0L4,4", stroke: "primary", width: 1.4 },
    ],
  },
  badges: { "tech-blip": { label: "信号点", ...futureBlip } },
  playerFont: "chakra-petch",
  player: {
    scenery: { ...futureScenery, exit: futureExit },
    backdrop: { landscape: "backdrop/landscape.webp", portrait: "backdrop/portrait.webp" },
    endingMotif: futureEndingMotif,
    ambient: futureAmbient,
  },
  stage: futureStage,
  kit: { title: "menu", subtitle: "caption", choices: "row", button: "terminal", panel: "frame", badge: "tech-blip", ending: "seal", controls: "strip" },
  note: "取科幻影视与游戏界面中常见的抬头显示（HUD）语言：取景框角标、刻度、瞄准环、电路走线与等宽字体，配琥珀色警示。这是虚构界面的类型惯例，不对应真实设备或某一部作品。",
  sources: [
    "Nathan Shedroff, Christopher Noessel, Make It So: Interaction Design Lessons from Science Fiction, Rosenfeld Media, 2012",
  ],
});

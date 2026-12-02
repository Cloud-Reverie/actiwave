/**
 * 唐·宫阙：宝相花、卷草纹、如意云头、庑殿顶与鸱尾剪影。
 * 播放器（ADR-061）：主菜单竖排入口、书法字幕、横排选项、如意云头按钮、卷轴面板、梅花角标；回廊里关键幕是重檐楼阁、过场幕是团扇（扇面嵌首帧）、选项点是朱印石台（B2a）；
 * 版式套装里的取值在对应版式实现前不生效（就绪闸门，schema.ts）。
 */
import { definePack, type OrnamentShape } from "../ornaments";
import { around, circle, dot, ellipse, petal, polar, rect } from "./geo";
import { tangDecor, tangEndingHall } from "./tang-scenery";
import { tangExit } from "./chapter-exits";
import { tangStage } from "./tang-stage";

const curl = "M-5,20C-5,6 0,-5 14,-5c5,0 7,4 4,7c-2,2 -5,0 -3.5,-2.5";
const leaf = "M-5,10q-6,-3 -5,-10q5,4 5,10Z";

/** 卷轴轴头：朱漆圆角方头、金边，两道箍 */
const rodCap = "M-12,-11h24q3,0 3,3v16q0,3 -3,3h-24q-3,0 -3,-3v-16q0,-3 3,-3Z";

const roofs = [
  // 正殿：庑殿顶（屋面微凹）+ 鸱尾 + 殿身 + 台基
  "M380,512q-16,-4 -12,-26q8,8 12,26Z M820,512q16,-4 12,-26q-8,8 -12,26Z",
  "M380,512L820,512Q900,552 1010,572L992,580Q600,566 208,580L190,572Q300,552 380,512Z",
  "M262,580H938V650H262Z",
  "M214,650H986V700H214Z",
  // 两侧配殿
  "M0,596L120,596Q160,620 214,632L200,638H-20V632Z M1080,596L1200,596V638H1000L986,632Q1040,620 1080,596Z",
];

/**
 * 回廊楼阁（重檐，原点为台基底部中心，约 280 宽）：设计稿「剧情回廊 · 唐·宫阙画卷」。
 * 下层是开间满幅的大窗（16:9，回廊里按 0.62 缩放后约 119 × 67，嵌分镜首帧），上檐下只留一道矮墙，整体压在 230 高以内。
 */
const pavilion: OrnamentShape[] = [
  { d: rect(-124, -9, 248, 9), fill: "idle" },
  { d: rect(-114, -18, 228, 9), fill: "ink-dim", opacity: 0.55 },
  { d: "M-114,-18H114", stroke: "primary", width: 1, opacity: 0.6 },
  { d: rect(-104, -150, 208, 132), fill: "stage-bg" },
  { d: rect(-113, -148, 9, 130) + rect(104, -148, 9, 130), fill: "accent" },
  { d: rect(-118, -158, 236, 9), fill: "primary-deep" },
  { d: "M-118,-158H118", stroke: "primary", width: 1 },
  { d: [-100, -75, -50, -25, 0, 25, 50, 75, 100].map((x) => circle(x, -153.5, 2)).join(""), fill: "primary" },
  { d: eave(136, -154, 34, 70), fill: "plaque-bg", stroke: "primary", width: 1.2 },
  { d: "M-70,-188H70", stroke: "primary", width: 3 },
  { d: "M-70,-188q-8,-6 -4,-16q4,2 4,8M70,-188q8,-6 4,-16q-4,2 -4,8", stroke: "primary", width: 2 },
  { d: rect(-46, -198, 92, 12), fill: "stage-bg" },
  { d: rect(-42, -197, 5, 10) + rect(37, -197, 5, 10), fill: "accent" },
  { d: eave(78, -196, 20, 34), fill: "plaque-bg", stroke: "primary", width: 1.2 },
  { d: "M-34,-216H34", stroke: "primary", width: 2.5 },
  { d: "M0,-216v-7", stroke: "primary", width: 2 },
  { d: circle(0, -226, 3.2), fill: "primary" },
  { d: "M-126,-154v8M126,-154v8", stroke: "primary", width: 1 },
  { d: circle(-126, -142, 4) + circle(126, -142, 4), fill: "primary-bright" },
];

/** 团扇圆心与扇面半径：过场幕的首帧嵌在扇面里 */
const FAN = { cy: -70, r: 40 };

/**
 * 团扇（过场幕，原点为扇座底部中心，约 100 宽）：朱漆扇柄插在小座上，金边扇框一圈宝相花点；扇面嵌这一幕的首帧。
 * 走过的扇框是金色、带一圈暖光，没走过的扇框暗。
 */
const fan = (lit: boolean): OrnamentShape[] => [
  ...(lit ? [{ d: circle(0, FAN.cy, FAN.r + 18), fill: "primary-bright" as const, opacity: 0.1 }] : []),
  { d: rect(-14, -6, 28, 6), fill: "ink-dim" },
  { d: rect(-3, -24, 6, 18), fill: lit ? "accent" : "ink-dim" },
  { d: circle(0, -25, 4), fill: lit ? "primary" : "idle" },
  { d: circle(0, FAN.cy, FAN.r + 7), fill: "frame-mat", stroke: lit ? "primary" : "idle", width: 2.4 },
  { d: circle(0, FAN.cy, FAN.r), fill: "primary-deep" },
  {
    d: around(12, (_, a) => {
      const [x, y] = polar(FAN.r + 3.5, a, [0, FAN.cy]);
      return circle(x, y, 1.5);
    }),
    fill: lit ? "primary-bright" : "idle",
  },
];

/** 庑殿檐口：半宽 w、檐口 y、举高 h、正脊半宽 ridge（屋面微凹，两端起翘） */
function eave(w: number, y: number, h: number, ridge: number): string {
  return `M${-w},${y}C${-w * 0.68},${y - 4} ${-w * 0.55},${y - 18} ${-ridge},${y - h}H${ridge}C${w * 0.55},${y - 18} ${w * 0.68},${y - 4} ${w},${y}L${w + 6},${y - 10}C${w - 6},${y - 4} ${w - 12},${y - 4} ${w - 16},${y - 5}H${-(w - 16)}C${-(w - 12)},${y - 4} ${-(w - 6)},${y - 4} ${-(w + 6)},${y - 10}Z`;
}

export const tangPack = definePack({
  id: "tang-palace",
  name: "唐·宫阙",
  // 2：加主题背景（ADR-068）
  // 3：回廊楼阁与殿门的窗加大，过场幕改成嵌首帧的团扇（ADR-061 补充，2026-12-02）
  version: 3,
  corner: {
    shapes: [
      { d: curl, stroke: "stage-bg", width: 3.4 },
      { d: curl, stroke: "primary", width: 1.4 },
      { d: leaf, fill: "primary", stroke: "stage-bg", width: 0.8 },
      { d: circle(-5, -5, 2.4), fill: "accent", stroke: "stage-bg", width: 0.8 },
    ],
  },
  crest: {
    shapes: [
      { d: around(6, (_, a) => dot(4.2, a, 2.4)), fill: "primary", stroke: "stage-bg", width: 0.8 },
      { d: circle(0, 0, 2), fill: "accent" },
    ],
  },
  plaques: {
    "tang-cloud": {
      label: "如意云头",
      base: "plank",
      cap: {
        shapes: [
          { d: circle(-4, -5, 4) + circle(-4, 5, 4) + circle(-8.2, 0, 4.2), fill: "plaque-bg", stroke: "plaque-line", width: 1 },
          { d: circle(-4, -5, 3.5) + circle(-4, 5, 3.5) + circle(-8.2, 0, 3.7) + "M-6,-4H1V4H-6Z", fill: "plaque-bg" },
          { d: "M-9,0c0,-2.4 3,-2.4 3,0c0,1.4 -1.6,1.4 -1.6,0.3", stroke: "accent", width: 1 },
        ],
      },
    },
  },
  endings: {
    "tang-baoxiang": {
      label: "宝相花",
      core: 10,
      shapes: [
        { d: around(8, (_, a) => petal(a, 8, 23, 6.5)), fill: "frame-mat", stroke: "primary", width: 1.2 },
        { d: around(8, (_, a) => petal(a, 8, 16.5, 4.2), 22.5), fill: "accent-soft", stroke: "accent", width: 0.8 },
        { d: around(8, (_, a) => petal(a, 12, 20, 2)), fill: "primary", opacity: 0.55 },
        { d: circle(0, 0, 10.8), stroke: "primary", width: 1 },
      ],
    },
  },
  textures: {
    "tang-palace": {
      label: "宫阙",
      scene: {
        shapes: [
          { d: roofs[4]!, fill: "ink", opacity: 0.05 },
          { d: roofs[1]!, fill: "ink", opacity: 0.08 },
          { d: roofs[0]!, fill: "ink", opacity: 0.08 },
          { d: roofs[2]!, fill: "ink", opacity: 0.05 },
          { d: roofs[3]!, fill: "ink", opacity: 0.07 },
          { d: "M300,584V648M380,584V648M460,584V648M540,584V648M660,584V648M740,584V648M820,584V648M900,584V648", stroke: "primary", width: 3, opacity: 0.08 },
        ],
      },
    },
  },
  trackMark: {
    shapes: [
      { d: "M-10,0C-7,-6 -2,-6 0,0S7,6 10,0", stroke: "stage-bg", width: 4 },
      { d: "M-10,0C-7,-6 -2,-6 0,0S7,6 10,0", stroke: "primary", width: 1.4 },
      { d: circle(-10, 0, 1.6) + circle(10, 0, 1.6), fill: "accent" },
    ] satisfies OrnamentShape[],
  },
  badges: {
    "tang-plum": {
      label: "梅花",
      shapes: [
        { d: around(5, (_, a) => circle(...polar(3.4, a), 2.7)), fill: "stage-bg" },
        { d: around(5, (_, a) => circle(...polar(3.4, a), 2.3)), fill: "accent" },
        { d: circle(0, 0, 1.2), fill: "primary-bright" },
      ],
    },
  },
  playerFont: "wenkai",
  player: {
    rodCap: {
      shapes: [
        { d: rodCap, fill: "accent", stroke: "primary", width: 1.2 },
        { d: "M-15,-4H15M-15,4H15", stroke: "primary", width: 0.8, opacity: 0.7 },
        { d: circle(0, 0, 1.6), fill: "primary" },
      ],
    },
    rod: {
      w: 34,
      h: 40,
      shapes: [
        { d: rect(0, 0, 34, 40), fill: "stage-bg" },
        { d: rect(6, 0, 18, 40), fill: "accent", opacity: 0.3 },
        { d: rect(11, 0, 7, 40), fill: "accent", opacity: 0.35 },
        { d: "M0.5,0V40M33.5,0V40", stroke: "primary-deep", width: 1, opacity: 0.8 },
      ],
    },
    ambient: {
      count: 14,
      motion: "rise",
      glyph: {
        shapes: [
          { d: circle(0, 0, 7), fill: "primary", opacity: 0.22 },
          { d: circle(0, 0, 3.2), fill: "primary-bright", opacity: 0.9 },
        ],
      },
    },
    scenery: {
      key: { shapes: pavilion, window: { x: -96, y: -142, w: 192, h: 108 } },
      minorLit: { shapes: fan(true) },
      minorDark: { shapes: fan(false) },
      minorWindow: { x: -FAN.r, y: FAN.cy - FAN.r, w: FAN.r * 2, h: FAN.r * 2, round: true },
      choice: {
        shapes: [
          { d: rect(-16, -2, 32, 6), fill: "ink-dim" },
          { d: "M-4,-3l4,-4l4,4Z", fill: "accent" },
          { d: circle(0, -16, 14), fill: "accent", stroke: "primary-bright", width: 1.5 },
          { d: "M-7,-19h14M-7,-14h9", stroke: "on-accent", width: 1.6 },
        ],
      },
      ending: tangEndingHall,
      decor: tangDecor,
      exit: tangExit,
    },
    backdrop: { landscape: "backdrop/landscape.webp", portrait: "backdrop/portrait.webp" },
    endingMotif: {
      shapes: [
        { d: around(8, (_, a) => ellipse(polar(150, a), 58, 120, a)), stroke: "primary", width: 2 },
        { d: circle(0, 0, 70) + circle(0, 0, 270), stroke: "primary", width: 2 },
      ],
    },
  },
  stage: tangStage,
  kit: { title: "menu", subtitle: "caption", choices: "row", button: "tang-cloud", panel: "scroll", badge: "tang-plum", codex: "book", ending: "seal", recap: "scroll" },
  note: "取唐代宫殿建筑与织物纹样。宝相花是隋唐盛行的组合花纹，把莲花、牡丹等花形归纳成放射对称的团花；卷草纹以波状茎蔓连续延展，日本称「唐草」；名牌与播放器按钮两端是如意云头；播放器的新内容角标是梅花，面板做成卷轴；背景是庑殿顶与鸱尾的宫殿剪影，参照现存唐代木构佛光寺东大殿（857 年）的屋面比例。配色取朱漆、金饰与深色木构。全屏页背景的远山前立着两座密檐方塔，取唐代砖塔常见的密檐形制（如西安小雁塔，707–709 年）。",
  sources: [
    "田自秉、吴淑生、田青《中国纹样史》，高等教育出版社，2003（隋唐纹样：宝相花、卷草纹）",
    "常沙娜主编《中国敦煌历代装饰图案》，清华大学出版社（唐代藻井与边饰）",
    "梁思成《中国建筑史》（佛光寺东大殿等唐代木构实例）",
  ],
});

import type { MapSpot, PlayBeat, PlayBundle, PlayRouteStop, PlayShot, RouteLeg } from "@actiwave/runtime-core";
import type { ThemeSpec } from "@actiwave/theme";

/**
 * 试衣间的章节路线示例（ADR-097，?route=1）：登船 -（森林 - 沉船，采珠场，图书室）- 亚特兰蒂斯。
 * 图书室要信任 ≥ 2：采珠场选「跳下去」、森林走完各加 1。亚特兰蒂斯接在沉船、采珠场、图书室后面，去了就错过没去的。
 * 画面是内联 SVG；pics 给一个目录时改用那里的 forest.jpg、wreck.jpg、pearl.jpg、study.jpg、atlantis.jpg、chamber.jpg（对设计稿时用，不进仓库）
 */
const art = (sky: string, sea: string, body: string) =>
  `data:image/svg+xml;charset=utf-8,${encodeURIComponent(
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1280 720"><defs><linearGradient id="g" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${sky}"/><stop offset="1" stop-color="${sea}"/></linearGradient></defs><rect width="1280" height="720" fill="url(#g)"/>${body}</svg>`,
  )}`;

const PICTURES: Record<string, string> = {
  chamber: art("#123238", "#071416", `<circle cx="640" cy="330" r="150" fill="#1d5a5e" stroke="#c0a76a" stroke-width="18"/><rect x="0" y="560" width="1280" height="160" fill="#0a1b1d"/>`),
  forest: art("#2c8d87", "#06211f", `<g fill="none" stroke="#0b2b26" stroke-width="16"><path d="M160,720C120,520 210,380 160,160M360,720C400,560 320,440 370,280M960,720C1000,520 920,400 970,200M1130,720C1090,560 1170,420 1120,120"/></g><circle cx="640" cy="520" r="60" fill="#e8b45a" opacity=".6"/>`),
  wreck: art("#1c4f5c", "#04141a", `<path d="M260,560L980,470L1060,600L300,650Z" fill="#0b2026"/><path d="M560,520L600,220M780,490L800,260" stroke="#0b2026" stroke-width="18"/>`),
  pearl: art("#3aa0a0", "#0a3438", `<path d="M0,120H1280" stroke="#bfe6df" stroke-width="10"/><path d="M640,120V600" stroke="#e7dcb8" stroke-width="6"/><circle cx="640" cy="620" r="30" fill="#f3ead2"/>`),
  study: art("#2a2118", "#0d0906", `<rect x="180" y="140" width="920" height="440" fill="#1a120b"/><g fill="#6b4a26"><rect x="220" y="180" width="840" height="30"/><rect x="220" y="320" width="840" height="30"/><rect x="220" y="460" width="840" height="30"/></g><circle cx="900" cy="420" r="60" fill="#e8b45a" opacity=".5"/>`),
  atlantis: art("#2f8f95", "#062427", `<g fill="#0f4a4c"><rect x="420" y="330" width="40" height="260"/><rect x="560" y="330" width="40" height="260"/><rect x="700" y="330" width="40" height="260"/><rect x="840" y="330" width="40" height="260"/><path d="M380,330L650,200L920,330Z"/></g>`),
};

/** 各处在鹦鹉螺主题航海图上的位置：日本以东、克雷斯波岛、瓦尼科罗岛、锡兰、大西洋。图书室就在船上，不放上图 */
const SPOTS: Record<string, MapSpot> = { a: { x: 0.7, y: 0.359 }, b: { x: 0.912, y: 0.338 }, c: { x: 0.815, y: 0.655 }, d: { x: 0.478, y: 0.517 }, e: { x: 0.11, y: 0.332 } };
/** 过马六甲、过托雷斯海峡、过红海与地中海的几个弯折点 */
const MALACCA: Array<[number, number]> = [[0.638, 0.435], [0.587, 0.547], [0.57, 0.564], [0.544, 0.532], [0.49, 0.541]];
const RED_SEA: Array<[number, number]> = [[0.377, 0.484], [0.337, 0.478], [0.306, 0.384], [0.269, 0.329], [0.188, 0.291], [0.135, 0.322]];
const TORRES: Array<[number, number]> = [[0.735, 0.657], [0.685, 0.644], [0.588, 0.642], [0.542, 0.598]];
const leg = (from: string, to: string, via: Array<[number, number]>): RouteLeg => ({ from, to, via: via.map(([x, y]) => ({ x, y })) });
const LEGS: RouteLeg[] = [
  leg("a", "b", [[0.758, 0.327], [0.838, 0.31]]),
  leg("b", "c", [[0.892, 0.478], [0.854, 0.581]]),
  leg("a", "d", [[0.677, 0.405], ...MALACCA]),
  leg("b", "d", [[0.85, 0.401], [0.72, 0.43], ...MALACCA]),
  leg("c", "d", TORRES),
  leg("c", "e", [[0.685, 0.644], [0.542, 0.598], ...RED_SEA]),
  leg("d", "e", RED_SEA),
];

export interface LabRouteOptions {
  theme?: ThemeSpec;
  pics?: string;
  title?: string;
  /** 地图式选路页；给网址时用它当底图，否则用主题自带的 */
  map?: true | string;
}

export function labRouteBundle(options: LabRouteOptions = {}): PlayBundle {
  const pic = (name: string) => (options.pics ? `${options.pics}/${name}.jpg` : PICTURES[name]!);
  const beat = (id: string, description: string, dialogue: PlayBeat["dialogue"] = []): PlayBeat => ({ id, durationMs: 6000, description, shotSize: "中景", cameraMove: "固定", lighting: "", dialogue, sfx: "" });
  const shot = (id: string, chapter: string, scene: string, title: string, beats: PlayBeat[], extra: Partial<PlayShot> = {}): PlayShot => ({
    id, chapter, title, summary: title, thumbUrl: pic(scene), beats: beats.map((b) => ({ ...b, description: `@${scene} ${b.description}` })), choices: [], effects: [], ...extra,
  });
  const trust = [{ key: "trust", op: "add" as const, value: 1 }];
  const ids = ["a1", "b1", "c1", "d1", "d2", "lib1", "e1"];
  return {
    schemaVersion: 1,
    meta: { title: "海底两万里", synopsis: "你被一艘叫鹦鹉螺号的船救了起来。船长问你：接下来想去哪？", coverUrl: pic("atlantis") },
    variables: [{ key: "trust", type: "number", initial: 0 }],
    chapters: [
      { id: "a", title: "登上鹦鹉螺", recap: { event: "舱门在身后合上", quotes: [{ speaker: "nemo", text: "从今天起，你们没有离开这艘船的自由。" }, { speaker: "ned", text: "那也得先找着舱门在哪儿。" }] } },
      { id: "b", title: "克雷斯波海底森林" },
      { id: "c", title: "瓦尼科罗沉船" },
      { id: "d", title: "锡兰采珠场", epigraph: "天不亮就下水。采珠人的绳子，今天比往常沉。", recap: { event: "绳子那头的人", quotes: [{ speaker: "nemo", text: "他跳下去的时候，没有先看我。", condition: { var: "trust", op: "gte", value: 1 } }, { speaker: "ned", text: "下回下水，把我的鱼叉带上。" }] } },
      { id: "lib", title: "尼莫的图书室" },
      { id: "e", title: "亚特兰蒂斯", recap: { event: "他等了很久的那句话", quotes: [{ speaker: "nemo", text: "人能毁掉的，海都替他们留着。" }] } },
    ],
    codex: [
      { id: "nemo", name: "尼莫", type: "character", portraitUrl: pic("study") },
      { id: "ned", name: "尼德兰", type: "character", portraitUrl: pic("chamber") },
      ...Object.keys(PICTURES).map((id) => ({ id, name: id, type: "scene" as const, portraitUrl: pic(id) })),
    ],
    storylines: [{
      id: "main",
      title: "鹦鹉螺号",
      graph: {
        nodes: [{ id: "s", kind: "start" }, ...ids.map((x) => ({ id: `n_${x}`, kind: "shot" as const, shot: x })), { id: "n_fin", kind: "ending", shot: "fin" }],
        edges: [{ from: "s", to: "n_a1" }, { from: "n_d1", to: "n_d2" }, { from: "n_e1", to: "n_fin" }],
      },
      route: {
        ...(options.title ? { title: options.title } : {}),
        stops: [
          { chapter: "a", entry: "a1" },
          { chapter: "b", entry: "b1", pictureUrl: pic("forest"), teaser: "尼莫邀你穿上潜水服，去他的猎场。" },
          { chapter: "c", entry: "c1", pictureUrl: pic("wreck"), teaser: "两艘船在珊瑚下面躺了六十年。" },
          { chapter: "d", entry: "d1", pictureUrl: pic("pearl"), teaser: "天不亮，采珠人就要下水了。" },
          { chapter: "e", entry: "e1", pictureUrl: pic("atlantis"), teaser: "夜里，尼莫一个人往海底的火光走去。" },
          { chapter: "lib", entry: "lib1", pictureUrl: pic("study"), teaser: "舱门关着，里面有翻书的声音。", condition: { var: "trust", op: "gte", value: 2 }, lockedHint: "尼莫还不够信任你" },
        ].map((stop) => (options.map && SPOTS[stop.chapter] ? { ...stop, spot: SPOTS[stop.chapter]! } : stop)) as PlayRouteStop[],
        ...(options.map ? { map: { ...(options.map === true ? {} : { pictureUrl: options.map }), here: "鹦鹉螺号在这里", aside: "就在船上", legs: LEGS } } : {}),
        links: [
          { from: "a", to: "b" }, { from: "a", to: "d" }, { from: "a", to: "lib" }, { from: "b", to: "c" }, { from: "c", to: "e" }, { from: "d", to: "e" }, { from: "lib", to: "e" },
        ],
      },
    }],
    shots: {
      a1: shot("a1", "a", "chamber", "舱门合上", [beat("a1_1", "铁舱里亮起一盏灯。", [{ speaker: "尼莫", text: "先生们，欢迎登上鹦鹉螺号。" }])]),
      b1: shot("b1", "b", "forest", "他的猎场", [beat("b1_1", "海藻高过头顶，灯光只照得见两步。")], { effects: trust }),
      c1: shot("c1", "c", "wreck", "珊瑚下的船", [beat("c1_1", "船钟还挂在原来的地方。")]),
      d1: shot("d1", "d", "pearl", "采珠人的绳子", [beat("d1_1", "绳子猛地绷直了。")], {
        choices: [{ id: "cd", anchorBeat: "d1_1", narration: "绳子那头的人没有上来。", options: [{ id: "jump", label: "跳下去", effects: trust }, { id: "hold", label: "先拉绳子", effects: [] }] }],
      }),
      d2: shot("d2", "d", "pearl", "水面", [beat("d2_1", "天亮了，海面上只剩一圈一圈的水纹。")]),
      lib1: shot("lib1", "lib", "study", "翻书的声音", [beat("lib1_1", "一万两千本书，每一本都写着他的名字。")]),
      e1: shot("e1", "e", "atlantis", "海底的火光", [beat("e1_1", "柱子一根接一根，从黑暗里亮起来。")]),
      fin: shot("fin", "e", "atlantis", "留下的人", [beat("fin_1", "你没有回头。")]),
    },
    ...(options.theme ? { theme: options.theme } : {}),
    gallery: { enabled: true, spoiler: "names" },
  };
}

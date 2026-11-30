import type { PlayBeat, PlayBundle, PlayEntity, PlayGallery } from "@actiwave/runtime-core";
import type { ThemeSpec } from "@actiwave/theme";

/**
 * 试衣间示例作品：一条剧情线、一张三选项选择卡（其中一项上锁）、两个结局。
 * 画面全是内联 SVG，确定性渲染，不依赖网络和生成服务。
 *
 * start → s1（第 2 拍后选择卡：A 跳 s2；B 跳 endB；C 需要信物，上锁）→ s2 → endA
 * cast：开局多一个选角画面（林照走主线，苏绾走一条从灯楼开始的短线）。
 * codex：实体带图鉴资料（ADR-063），另加一件物品与一个词条（剧情里没出现，保持未收录）。
 * codex = "live"：出场与收录（C2b）——第一拍旁白提到词条「上元」，第二拍苏绾在场并把腰牌塞给你。
 * codexLabels：图鉴自定义名称（C3）——标题与人物分类取满 8 个字（看排版），词条「典故」，物品与地点用默认名。
 */

const svg = (body: string, w = 1280, h = 720) =>
  `data:image/svg+xml;charset=utf-8,${encodeURIComponent(
    `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">${body}</svg>`,
  )}`;

const NIGHT_PALACE = svg(`
  <defs><linearGradient id="sky" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#0e1630"/><stop offset="1" stop-color="#3a2a3e"/></linearGradient></defs>
  <rect width="1280" height="720" fill="url(#sky)"/>
  <circle cx="1040" cy="140" r="56" fill="#f4e3b5"/>
  <path d="M120,470 L640,300 L1160,470 Z" fill="#1a1220"/>
  <rect x="220" y="470" width="840" height="250" fill="#24161f"/>
  <path d="M260,470 L640,360 L1020,470 Z" fill="#2c1a22"/>
  <g fill="#e8a74a"><rect x="300" y="520" width="40" height="60"/><rect x="420" y="520" width="40" height="60"/><rect x="820" y="520" width="40" height="60"/><rect x="940" y="520" width="40" height="60"/></g>
  <g fill="#d1453b"><circle cx="560" cy="430" r="18"/><circle cx="720" cy="430" r="18"/></g>
  <rect x="580" y="560" width="120" height="160" fill="#120b10"/>`);

const LANTERN_STREET = svg(`
  <defs><linearGradient id="st" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#2a1a2e"/><stop offset="1" stop-color="#6b3b2a"/></linearGradient></defs>
  <rect width="1280" height="720" fill="url(#st)"/>
  <rect x="0" y="200" width="300" height="520" fill="#1f1418"/><rect x="980" y="160" width="300" height="560" fill="#1f1418"/>
  <path d="M300,720 L560,380 L720,380 L980,720 Z" fill="#3a2620"/>
  <g fill="#f0b04a"><circle cx="200" cy="260" r="22"/><circle cx="1080" cy="230" r="22"/><circle cx="420" cy="320" r="14"/><circle cx="860" cy="300" r="14"/><circle cx="560" cy="360" r="9"/><circle cx="720" cy="350" r="9"/></g>`);

const figure = (robe: string, sash: string) =>
  svg(
    `<ellipse cx="200" cy="130" rx="62" ry="70" fill="#e9cfb5"/>
     <path d="M138,110 Q200,20 262,110 L262,90 Q200,40 138,90 Z" fill="#1d1418"/>
     <path d="M70,720 Q80,260 200,220 Q320,260 330,720 Z" fill="${robe}"/>
     <rect x="110" y="380" width="180" height="26" fill="${sash}"/>`,
    400,
    720,
  );

const LIN = figure("#2f4a6b", "#d6a650");
const SU = figure("#7b2d3a", "#e8d3a0");

const thumb = (bg: string, mark: string) =>
  svg(`<rect width="320" height="180" fill="${bg}"/><circle cx="160" cy="90" r="40" fill="${mark}"/>`, 320, 180);

const beat = (id: string, description: string, dialogue: PlayBeat["dialogue"] = [], durationMs = 8000): PlayBeat => ({
  id,
  durationMs,
  description,
  shotSize: "中景",
  cameraMove: "固定",
  lighting: "",
  dialogue,
  sfx: "",
});

/** 「一套极端 AI 主题」：亮色、高饱和、display 字体，用来压验收矩阵的边界 */
export const EXTREME_THEME: ThemeSpec = {
  version: 1,
  source: "ai",
  name: "霓虹糖果",
  mode: "light",
  palette: { bg: "#fff4fb", ink: "#2b0a3d", primary: "#ff2fa0", exit: "#00b8d9", idle: "#f7c6e3", accent: "#ffd400" },
  frame: "glow",
  plaque: "capsule",
  track: { style: "glow", meander: true },
  ending: "hex",
  marker: "dot",
  backdrop: { cover: 0.6, blur: 6, wash: 0.3, texture: "grid" },
  font: "display",
};

const TOKEN = svg(
  `<rect width="400" height="400" fill="#1a1420"/>
   <rect x="130" y="70" width="140" height="260" rx="18" fill="#c9a24a"/>
   <rect x="150" y="90" width="100" height="220" rx="10" fill="none" stroke="#5a3b16" stroke-width="6"/>
   <circle cx="200" cy="130" r="16" fill="#5a3b16"/>
   <path d="M170,200h60M170,236h60M170,272h60" stroke="#5a3b16" stroke-width="8"/>`,
  400,
  400,
);

/** 图鉴资料（?codex=1）：人物有头衔、别称、小传与相关条目；物品与词条剧情里没出现 */
const CODEX_PLAYER: Record<string, NonNullable<PlayEntity["player"]>> = {
  lin: {
    visible: true,
    announce: true,
    title: "金吾卫中郎将",
    intro: "奉命巡夜，却收到一封没有署名的信。",
    bio: "林照出身将门，十七岁入金吾卫，掌皇城夜禁。\n三年前上元夜，他在灯楼下错过了一个人，从此每年这一夜都自请巡城。",
    aliases: ["林大人"],
    related: ["su", "token"],
  },
  su: { visible: true, announce: true, title: "尚书府千金", intro: "写信的人。她知道灯楼上等着的是谁。", bio: "苏绾自幼随父在宫中走动，认得每一道侧门。", related: ["lin", "palace"] },
  palace: { visible: true, announce: true, intro: "皇城正门，上元夜也不开。", bio: "守卫每两个时辰换一次岗，换岗时侧门有半盏茶的空当。" },
  street: { visible: true, announce: true, intro: "上元夜的灯市，从宫门一直铺到灯楼下。" },
  token: { visible: true, announce: true, title: "信物", intro: "金吾卫出入皇城的凭证。", bio: "铜胎鎏金，背面刻着持有人的名字。" },
  lantern: { visible: true, announce: true, intro: "正月十五，一年里唯一不宵禁的夜晚。", related: ["street"] },
};

/** 试衣间的回响配音：一段轻声单音（8 kHz、8 位 WAV），只为能点播放 */
function toneWav(ms: number): string {
  const rate = 8000;
  const n = Math.round((rate * ms) / 1000);
  const bytes = new Uint8Array(44 + n);
  const v = new DataView(bytes.buffer);
  const str = (at: number, s: string) => [...s].forEach((c, i) => v.setUint8(at + i, c.charCodeAt(0)));
  str(0, "RIFF");
  v.setUint32(4, 36 + n, true);
  str(8, "WAVE");
  str(12, "fmt ");
  v.setUint32(16, 16, true);
  v.setUint16(20, 1, true);
  v.setUint16(22, 1, true);
  v.setUint32(24, rate, true);
  v.setUint32(28, rate, true);
  v.setUint16(32, 1, true);
  v.setUint16(34, 8, true);
  str(36, "data");
  v.setUint32(40, n, true);
  for (let i = 0; i < n; i++) bytes[44 + i] = 128 + Math.round(20 * Math.sin((2 * Math.PI * 440 * i) / rate) * Math.min(1, i / 400, (n - i) / 400));
  let bin = "";
  for (const b of bytes) bin += String.fromCharCode(b);
  return `data:audio/wav;base64,${btoa(bin)}`;
}

export function labBundle(options: { theme?: ThemeSpec; spoiler?: PlayGallery["spoiler"]; cast?: boolean; endingInfo?: boolean; codex?: boolean | "live"; codexLabels?: boolean; echoes?: boolean; idle?: 1 | 2; lineBackdrop?: boolean; chapterBackdrop?: boolean; recap?: "voice" | "text"; nameCard?: boolean; video?: "ok" | "broken" | "hung" } = {}): PlayBundle {
  const live = options.codex === "live";
  // 拍视频（?video=ok|broken|hung）：三拍都挂视频，b1 与 b3 是同一条（P-116）；b2 是同一条、不存在的地址、或永远不回应的地址（P-117）。
  // lab/tmp/idle.mp4 由 ffmpeg 现生成（见 main.tsx 说明），不进仓库
  const clip = "/tmp/idle.mp4";
  const video = (url: string) => (options.video ? { videoUrl: url } : {});
  const second = options.video === "broken" ? "/tmp/missing.mp4" : options.video === "hung" ? "/__hang.mp4" : clip;
  // 章节结算（ADR-064 E5，?recap=voice|text）：s1、endB 归第一章，s2、endA 归第二章；
  // s1 选「随她上楼」跨章出第一章结算，走到 endA 后点「继续」出第二章结算。voice 时苏绾的评语有配音
  const recap = options.recap;
  const inChapter = (id: string) => (recap ? { chapter: id } : {});
  const entities: PlayEntity[] = [
    { id: "palace", name: "宫门", type: "scene", portraitUrl: NIGHT_PALACE },
    { id: "street", name: "灯市", type: "scene", portraitUrl: LANTERN_STREET },
    { id: "lin", name: "林照", type: "character", portraitUrl: LIN, fullFrontUrl: LIN },
    { id: "su", name: "苏绾", type: "character", portraitUrl: SU, fullFrontUrl: SU },
    ...(options.codex
      ? [
          { id: "token", name: "金吾卫腰牌", type: "item" as const, portraitUrl: TOKEN },
          { id: "lantern", name: "上元", type: "custom" as const },
        ]
      : []),
  ];
  return {
    schemaVersion: 1,
    meta: {
      title: "灯下来信",
      synopsis: "上元夜，一封没有署名的信把你引到宫门外。信里说，有人会在灯楼下等你。",
      coverUrl: NIGHT_PALACE,
    },
    variables: [{ key: "token", type: "number", initial: 0 }],
    ...(recap
      ? {
          chapters: [
            {
              id: "ch1",
              title: "宫门",
              epigraph: "上元夜，一封没有署名的信。",
              // 章节画卷背景（ADR-064 E7，?backdrop=chapter）：第一章借未来科技的全景，本线仍是蒸汽朋克的，看出本章优先
              ...(options.chapterBackdrop ? { backdrop: { landscape: "/future-tech/1/backdrop/landscape.webp", portrait: "/future-tech/1/backdrop/portrait.webp" } } : {}),
              recap: {
                event: "收到来信",
                quotes: [
                  { speaker: "su", text: "你肯来，说明你还记得三年前的事。", ...(recap === "voice" ? { voice: { url: toneWav(1800), ms: 1800 } } : {}) },
                  { speaker: "lin", text: "宫门外站着的那个人，比信上写的更犹豫。", condition: { var: "token", op: "gte" as const, value: 1 } },
                  { speaker: "lin", text: "她来了。我还没想好第一句话。" },
                ],
              },
            },
            {
              id: "ch2",
              title: "灯楼",
              epigraph: "满城灯火在脚下。",
              recap: {
                event: "灯楼重逢",
                quotes: [
                  { speaker: "lin", text: "三年前我错过了一次，今夜不会了。" },
                  { speaker: "su", text: "我把信交出去的时候，就知道你会上楼。", ...(recap === "voice" ? { voice: { url: toneWav(2600), ms: 2600 } } : {}) },
                ],
              },
            },
          ],
        }
      : {}),
    codex: options.codex ? entities.map((e) => ({ ...e, player: CODEX_PLAYER[e.id] })) : entities,
    storylines: [
      {
        id: "main",
        title: "灯下来信",
        // 剧情线画卷背景（ADR-063 C9，?backdrop=line）：借蒸汽朋克的全景当本线背景，在别的主题上一眼看出优先级
        ...(options.lineBackdrop || options.chapterBackdrop ? { backdrop: { landscape: "/steampunk/1/backdrop/landscape.webp", portrait: "/steampunk/1/backdrop/portrait.webp" } } : {}),
        graph: {
          nodes: [
            { id: "n_start", kind: "start" },
            { id: "n_s1", kind: "shot", shot: "s1" },
            { id: "n_s2", kind: "shot", shot: "s2" },
            { id: "n_endA", kind: "ending", shot: "endA" },
            { id: "n_endB", kind: "ending", shot: "endB" },
          ],
          edges: [
            { from: "n_start", to: "n_s1" },
            { from: "n_s1", to: "n_s2" },
            { from: "n_s2", to: "n_endA" },
          ],
        },
      },
      ...(options.cast
        ? [
            {
              id: "su_line",
              title: "灯楼之上",
              graph: {
                nodes: [
                  { id: "m_start", kind: "start" as const },
                  { id: "m_s2", kind: "shot" as const, shot: "s2" },
                  { id: "m_endA", kind: "ending" as const, shot: "endA" },
                ],
                edges: [
                  { from: "m_start", to: "m_s2" },
                  { from: "m_s2", to: "m_endA" },
                ],
              },
            },
          ]
        : []),
    ],
    shots: {
      s1: {
        id: "s1",
        ...inChapter("ch1"),
        title: "宫门夜叩",
        summary: "上元夜，你按信上说的来到宫门外。",
        thumbUrl: thumb("#1a1630", "#e8a74a"),
        beats: [
          { ...beat("b1", live ? "@palace 前灯火通明，上元夜守卫换岗的间隙，一道人影从侧门闪出。" : "@palace 前灯火通明，守卫换岗的间隙，一道人影从侧门闪出。"), ...video(clip) },
          {
            ...beat("b2", live ? "@palace @su @token 苏绾压低声音，把一块腰牌塞进你手里。" : "@palace @su 苏绾压低声音。", [
              { speaker: "苏绾", text: "信是我写的。灯楼上有人在等你，可你得先想好，要不要跟我走。" },
            ]),
            ...video(second),
          },
        ],
        choices: [
          {
            id: "c1",
            anchorBeat: "b2",
            narration: "要跟她上灯楼吗？",
            options: [
              { id: "optA", label: "随她上楼", effects: [], goto: "s2" },
              { id: "optB", label: "转身离开", effects: [], goto: "endB" },
              {
                id: "optC",
                label: "亮出信物，让她先说实话",
                effects: [],
                condition: { var: "token", op: "gte", value: 1 },
                lockedHint: "需要先拿到金吾卫腰牌",
              },
            ],
          },
        ],
        effects: [],
        // 待机画面（ADR-063 C8，?idle=1|2）：lab/tmp/idle.mp4 由 ffmpeg 现生成（见 main.tsx 说明），不进仓库
        ...(options.idle
          ? { idles: { c1: { clips: options.idle === 1 ? [{ url: "/tmp/idle.mp4", from: 1, to: 3 }] : [{ url: "/tmp/idle.mp4", from: 1, to: 3 }, { url: "/tmp/idle.mp4", from: 4 }] } } }
          : {}),
      },
      s2: {
        id: "s2",
        ...inChapter("ch2"),
        title: "灯楼",
        summary: "灯楼顶层，林照背对着你。",
        thumbUrl: thumb("#3a2620", "#f0b04a"),
        beats: [
          {
            ...beat("b3", "@street @lin 灯楼顶层，满城灯火在脚下。", [
              { speaker: "林照", text: "你终于来了。这封信，我等了三年才敢寄出去。" },
            ]),
            // 人名题卡（ADR-063 C6，?namecard=1）：林照在这一拍亮题卡，回看也亮
            ...(options.nameCard ? { card: { entity: "lin", title: "金吾卫中郎将·等信人" } } : {}),
            ...video(clip),
          },
        ],
        choices: [],
        effects: [],
      },
      endA: {
        id: "endA",
        ...inChapter("ch2"),
        title: "灯火可亲",
        summary: "你留在了灯楼上，和他一起看完了这一夜的灯。",
        thumbUrl: thumb("#2a1a2e", "#d6a650"),
        beats: [beat("b4", "@street 的灯一盏盏熄灭，只有灯楼还亮着。")],
        choices: [],
        effects: [],
        // 结局信息（ADR-063，?ending=info）：普通结局、提示、关键选择在 s1
        ...(options.endingInfo ? { ending: { tone: "neutral" as const, hint: "若在宫门外转身离开，这封信会有另一种下文。", hintShot: "s1" } } : {}),
        // 回响（ADR-063 C7，?echo=1）：苏绾有配音，林照只有文字
        ...(options.echoes
          ? {
              echoes: [
                { speaker: "su", text: "那封信是我写的。我想看看，你会不会为一封没有署名的信走到灯楼下。", voice: { url: toneWav(2300), ms: 2300 } },
                { speaker: "lin", text: "三年前我错过了一次，今夜不会了。" },
              ],
            }
          : {}),
      },
      endB: {
        id: "endB",
        ...inChapter("ch1"),
        title: "宫门深似海",
        summary: "你转身离开，那封信再也没有下文。",
        thumbUrl: thumb("#0e1630", "#7b2d3a"),
        beats: [beat("b5", "@palace 在身后合上，灯火一层层暗下去。")],
        choices: [],
        effects: [],
      },
    },
    ...(options.cast
      ? {
          selection: {
            prompt: "这一夜，你是谁？",
            candidates: [
              { storylineId: "main", character: "lin", name: "林照", portraitUrl: LIN, intro: "金吾卫，奉命巡夜，却收到一封没有署名的信。" },
              { storylineId: "su_line", character: "su", name: "苏绾", portraitUrl: SU, intro: "写信的人。她知道灯楼上等着的是谁。" },
            ],
          },
        }
      : {}),
    ...(options.theme ? { theme: options.theme } : {}),
    ...(options.codexLabels ? { codexLabels: LAB_CODEX_LABELS } : {}),
    gallery: { enabled: true, spoiler: options.spoiler ?? "names" },
  };
}

/** 图鉴自定义名称（?labels=1） */
export const LAB_CODEX_LABELS = { title: "上元灯市风物图志", character: "城中往来人物列传", custom: "典故" };

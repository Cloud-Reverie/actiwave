import { createRoot } from "react-dom/client";
import { emptyProgress, type PlayBundle, type PlayProgress, type SaveData } from "@actiwave/runtime-core";
import { PLAYER_SLOTS, freezePlayerSkin, getOrnament, getPreset, markPlayerReady, normalizeTheme, packAssetFiles, type PlayerSlot, type ThemeSpec } from "@actiwave/theme";
import { ActiwavePlayer, type SaveStorage } from "../src";
import { EXTREME_THEME, labBundle } from "./fixture";
import { withLabEnglish } from "./fixture-en";
import { labRouteBundle } from "./fixture-route";
import { GraphicsSheet } from "./sheet";

/**
 * 查询参数：
 * - theme：none（无主题，经典播放器）| extreme（极端自定义主题）| 任一预设 id（lingbo、ink、tang、steampunk、future…）
 * - lang：zh | en（界面语言；作品有这种语言时内容也跟着换）
 * - content=en：示例作品带英文版（ADR-074，原文中文 + 英文叠加层），配合 lang=en 看英文排版
 * - spoiler：hidden | names | open（回廊剧透档位）
 * - codex=1：实体带图鉴资料（ADR-063），进度里预先看过 s1、s2（物品与词条保持未收录），苏绾已在图鉴里看过
 * - codex=live：出场与收录（C2b），进度为空，第一拍提示词条、第二拍亮苏绾的出场卡与腰牌提示
 * - labels=1：图鉴自定义名称（C3），配合 codex 使用
 * - namecard=1：人名题卡（C6），林照在 s2 第一拍亮题卡（回看也亮）
 * - cast=1：开局多一个选角画面
 * - echo=1：结局「灯火可亲」带两句回响（C7），苏绾有配音、林照只有文字
 * - recap=voice|text：两章（宫门、灯楼），s1 选「随她上楼」出第一章结算，结局「灯火可亲」点「继续」出第二章结算（ADR-064 E5）；voice 时苏绾的评语有配音
 * - backdrop=line：主线带自己的画卷背景（C9，借蒸汽朋克的全景），回廊优先用它
 * - backdrop=chapter：在 backdrop=line 之上第一章另有画卷背景（ADR-064 E7，借未来科技的全景），配合 recap 使用；分章画卷优先用本章的
 * - idle=1|2：第一张选择卡带待机画面（C8）；1 是一段 1～3 秒循环，2 是 1～3 秒与 4 秒到结尾两段轮换。
 *   视频先现生成（tmp/ 不进仓库）：ffmpeg -f lavfi -i testsrc2=size=640x360:rate=24:duration=6 -pix_fmt yuv420p -c:v libx264 lab/tmp/idle.mp4
 * - video=ok|broken|hung：三拍都挂视频（同上面的 lab/tmp/idle.mp4）。ok 是三拍同一条（复用视频每拍从头播，P-116）；
 *   broken 是第二拍的地址不存在，hung 是第二拍的地址永远不回应（加载失败或久载不出时不把玩家困住，P-117）
 * - player=title:poster,choices:row：播放器版式覆盖项（写进主题的 player；需要同时指定主题）。
 *   列出的取值在试衣间里临时登记为已实现（markPlayerReady），便于预览开发中的版式；真实发布仍受就绪闸门约束
 * - ready=title:menu,button:pack：只登记已实现、不写覆盖项，用来预览纹样包套装（如唐·宫阙）上线后的样子
 * - view=sheet&pack=tang-palace：纹样包图形样张（暗色与亮色语义色各一份）
 * - panorama=0：不带纹样包全景（看封面虚化退路）
 * - plate=0：不带纹样包位图铭牌与入口图标（看矢量退路）
 * - skin=0：不带皮肤快照（默认像真实发布包一样，有主题就带 freezePlayerSkin 的快照）
 * - cover=<地址>：换作品封面（如截图脚本拦截的本地图片），看主菜单压在不同封面上的效果
 * - titleimg=<地址>：作品标题图（ADR-073），主菜单画图不写字
 * - titlevideo=<地址>、titlemusic=<地址>：标题画面的视频与配乐（ADR-102），素材放 lab/tmp/
 * - brand=1：带平台标识（网页播放页的样子），看它有没有压住别的内容
 * - inset=40,0,0,0：假装屏幕四边（上右下左，像素）有摄像头或圆角要让开（ADR-103，同安卓壳写的 --aw-inset-*）
 * - keep=1：存档存进 sessionStorage，玩几拍后刷新，主菜单显示「继续」与「上次停在」
 * - seen=分镜#0,分镜#1：这些拍算看过（可以中途点过去）
 * - progress=some：进度里预先走过 s1 并达成结局 endA（主菜单的探索度、结局菱形与计数有内容）
 * - route=1：换成章节路线的示例作品（ADR-097，fixture-route.ts）：走完一章选下一章；routetitle 换选路页标题，
 *   pics=<目录> 换成那个目录里的图片（对设计稿用）
 * - bundle=tmp/x.json：换成 lab/tmp 里的发布包（不进仓库；网站 /api/works/<id>/versions/<v>/bundle 的内容，视频地址改成 tmp/ 下的文件），
 *   看真实作品的画面、声音和台词换句（ADR-101）；theme 不写时用包里自带的主题
 * 存档只放内存，每次打开都是全新开局。
 */
const params = new URLSearchParams(location.search);
const insets = params.get("inset")?.split(",") ?? [];
["top", "right", "bottom", "left"].forEach((side, i) => insets[i] && document.documentElement.style.setProperty(`--aw-inset-${side}`, `${insets[i]}px`));
const themeId = params.get("theme") ?? "none";
const picked: ThemeSpec | undefined =
  themeId === "none" ? undefined : themeId === "extreme" ? EXTREME_THEME : getPreset(themeId)?.theme;
if (themeId !== "none" && !picked) throw new Error(`未知主题：${themeId}`);
const overrides = Object.fromEntries(
  (params.get("player") ?? "")
    .split(",")
    .filter(Boolean)
    .map((pair) => pair.split(":") as [string, string]),
);
const readyPairs = [...Object.entries(overrides), ...(params.get("ready") ?? "").split(",").filter(Boolean).map((pair) => pair.split(":"))];
for (const [slot, value] of readyPairs) {
  if (PLAYER_SLOTS.includes(slot as PlayerSlot) && value) markPlayerReady(slot as PlayerSlot, [value]);
}
const theme: ThemeSpec | undefined = picked && Object.keys(overrides).length > 0 ? { ...picked, player: overrides } : picked;
const locale = params.get("lang") === "en" ? "en" : "zh";
const spoiler = (params.get("spoiler") ?? "names") as "hidden" | "names" | "open";

const codexParam = params.get("codex");
const codex = codexParam === "live" ? ("live" as const) : codexParam === "1";

function memoryStorage(): SaveStorage {
  // keep=1：存档放进 sessionStorage，刷新后主菜单有「继续」与「上次停在」
  const keep = params.get("keep") === "1";
  let save: SaveData | null = keep ? (JSON.parse(sessionStorage.getItem("lab.save") ?? "null") as SaveData | null) : null;
  let progress: PlayProgress | null =
    codex === true
      ? { ...emptyProgress(), seenBeats: ["s1#0", "s1#1", "s2#0"], codexViewed: ["su"] }
      : params.get("progress") === "some"
      ? { ...emptyProgress(), visitedShots: ["s1", "endA"], endings: [{ shot: "endA", at: "2026-12-01T00:00:00Z" }], galleryOpenedAt: "2026-12-02T00:00:00Z" }
      : params.get("seen")
      ? { ...emptyProgress(), seenBeats: params.get("seen")!.split(",") }
      : null;
  return {
    load: () => save,
    save: (data) => {
      save = data;
      if (keep) sessionStorage.setItem("lab.save", JSON.stringify(data));
    },
    clear: () => void (save = null),
    loadProgress: () => progress,
    saveProgress: (p) => void (progress = p),
  };
}

const real = params.get("bundle") ? ((await (await fetch(params.get("bundle")!)).json()) as PlayBundle) : null;
const base = real ? { ...real, ...(theme ? { theme } : {}) } : params.get("route") ? labRouteBundle({ theme, pics: params.get("pics") ?? undefined, title: params.get("routetitle") ?? undefined, map: params.get("map") === "1" ? true : (params.get("map") ?? undefined) }) : labBundle({ theme, spoiler, cast: params.get("cast") === "1", endingInfo: params.get("ending") === "info", codex, codexLabels: params.get("labels") === "1", echoes: params.get("echo") === "1", idle: params.get("idle") === "1" ? 1 : params.get("idle") === "2" ? 2 : undefined, lineBackdrop: params.get("backdrop") === "line", chapterBackdrop: params.get("backdrop") === "chapter", recap: params.get("recap") === "voice" ? "voice" : params.get("recap") === "text" ? "text" : undefined, nameCard: params.get("namecard") === "1", video: (["ok", "broken", "hung"] as const).find((v) => v === params.get("video")) });
/** 纹样包全景：试衣间把 packages/theme/assets 当静态目录（vite publicDir），地址形如 /<包>/<版本>/<相对路径>；真实发布包里是对象存储地址 */
function labSkin(spec: ThemeSpec) {
  const normalized = normalizeTheme(spec);
  const skin = freezePlayerSkin(normalized);
  const pack = getOrnament(normalized.ornament);
  const b = pack?.player?.backdrop;
  if (!pack) return skin;
  const url = (rel: string) => `/${pack.id}/${pack.version}/${rel}`;
  const backdrop = b && params.get("panorama") !== "0" ? { backdrop: { landscape: url(b.landscape), portrait: url(b.portrait) } } : {};
  // plate=0：不带全景以外的位图（铭牌、图标、圆钮、进度条、边框、结局章、立绘框；看矢量退路）
  const panorama = new Set(b ? [b.landscape, b.portrait] : []);
  const rels = params.get("plate") !== "0" ? packAssetFiles(pack).filter((r) => !panorama.has(r)) : [];
  const files = rels.length ? { files: Object.fromEntries(rels.map((r) => [r, url(r)])) } : {};
  const assets = { ...backdrop, ...files };
  return Object.keys(assets).length ? { ...skin, assets } : skin;
}
const cover = params.get("cover");
const titleImg = params.get("titleimg");
const titleVideo = params.get("titlevideo");
const titleMusic = params.get("titlemusic");
const withCover = { ...base, meta: { ...base.meta, ...(cover ? { coverUrl: cover } : {}), ...(titleImg ? { titleImageUrl: titleImg } : {}), ...(titleVideo ? { titleVideoUrl: titleVideo } : {}), ...(titleMusic ? { titleMusicUrl: titleMusic } : {}) } };
const skinned = theme && params.get("skin") !== "0" ? { ...withCover, skin: labSkin(theme) } : withCover;
const bundle = params.get("content") === "en" ? withLabEnglish(skinned) : skinned;
const storage = memoryStorage();
const brandLogo = new URL("../../../apps/web/public/brand/brand-horizontal-dark.svg", import.meta.url).href;
const branding = params.get("brand") === "1" ? <img src={brandLogo} alt="ActiWave · 凌波" style={{ display: "block", width: Math.min(window.innerWidth, window.innerHeight) < 500 ? 112 : 156, height: "auto" }} /> : undefined;

const root = createRoot(document.getElementById("root")!);
if (params.get("view") === "sheet") root.render(<GraphicsSheet packId={params.get("pack") ?? "tang-palace"} />);
else root.render(
  <div style={{ position: "fixed", inset: 0 }}>
    <ActiwavePlayer bundle={bundle} saveStorage={storage} locale={locale} branding={branding} onExit={() => undefined} />
  </div>,
);

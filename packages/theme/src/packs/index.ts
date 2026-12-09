/**
 * 首批文化纹样包与对应预设（ADR-053 T8，规格 §4.3–§4.5）。导入本模块即注册纹样包。
 */
import { registerOrnament, type OrnamentPack } from "../ornaments";
import type { ThemeSpec } from "../schema";
import { decoPack } from "./deco";
import { deepseaPack } from "./deepsea";
import { egyptPack } from "./egypt";
import { futurePack } from "./future";
import { gothicPack } from "./gothic";
import { nautilusPack } from "./nautilus";
import { steampunkPack } from "./steampunk";
import { tangPack } from "./tang";
import { ukiyoePack } from "./ukiyoe";
import { voyagePack } from "./voyage";

export const CULTURE_PACKS: readonly OrnamentPack[] = [tangPack, ukiyoePack, egyptPack, gothicPack, steampunkPack, voyagePack, futurePack, decoPack, deepseaPack, nautilusPack];
for (const pack of CULTURE_PACKS) registerOrnament(pack);

type Look = Omit<ThemeSpec, "version" | "source" | "preset" | "name" | "ornament" | "note">;

export interface CulturePreset {
  id: string;
  pack: OrnamentPack;
  look: Look;
  summary: string;
  tags: string[];
}

export const CULTURE_PRESETS: readonly CulturePreset[] = [
  {
    id: "tang",
    pack: tangPack,
    summary: "朱漆金饰的深色画卷，宝相花结局章、卷草角花、如意云头名牌，背景是宫殿屋脊剪影。适合宫廷、历史、权谋。",
    tags: ["东方", "历史", "深色"],
    look: {
      mode: "dark",
      palette: { bg: "#1b1512", ink: "#f1e6d2", primary: "#d6a650", exit: "#9c7a3c", idle: "#5a4a3e", accent: "#c0392b" },
      frame: "chamfer",
      plaque: "tang-cloud",
      track: { style: "double", meander: true },
      ending: "tang-baoxiang",
      marker: "seal",
      backdrop: { cover: 0.35, blur: 18, wash: 0.6, texture: "tang-palace" },
      font: "serif",
    },
  },
  {
    id: "ukiyoe",
    pack: ukiyoePack,
    summary: "和纸底、普鲁士蓝与朱色，霞云角饰、题签名牌、青海波结局章与浪纹底边。适合江户、市井、海边故事。",
    tags: ["东方", "版画", "浅色"],
    look: {
      mode: "light",
      palette: { bg: "#f3ead8", ink: "#1f2a44", primary: "#2c4f7c", exit: "#6b8fb0", idle: "#b9ad97", accent: "#b8432f" },
      frame: "hairline",
      plaque: "ukiyoe-slip",
      track: { style: "ink", meander: true },
      ending: "ukiyoe-seigaiha",
      marker: "seal",
      backdrop: { cover: 0.45, blur: 12, wash: 0.7, texture: "ukiyoe-waves" },
      font: "serif",
    },
  },
  {
    id: "egypt",
    pack: egyptPack,
    summary: "砂岩底、绿松石蓝与红玉髓，彩色方块角饰、王名圈名牌、睡莲团花与睡莲饰带。适合古文明、探险、神秘题材。",
    tags: ["世界", "古代", "浅色"],
    look: {
      mode: "light",
      palette: { bg: "#efe3c6", ink: "#2a2218", primary: "#1f6f8b", exit: "#4f9aa8", idle: "#c4b28c", accent: "#b5651d" },
      frame: "hairline",
      plaque: "cartouche",
      track: { style: "double", meander: true },
      ending: "egypt-lotus",
      marker: "dot",
      backdrop: { cover: 0.4, blur: 14, wash: 0.72, texture: "egypt-frieze" },
      font: "serif",
    },
  },
  {
    id: "gothic",
    pack: gothicPack,
    summary: "深色殿堂里的钴蓝与宝石红，尖拱画框、四叶饰角花、玫瑰窗结局章、铅条菱格背景。适合中世纪、奇幻、悬疑。",
    tags: ["欧洲", "中世纪", "深色"],
    look: {
      mode: "dark",
      palette: { bg: "#12141f", ink: "#ece6d6", primary: "#4a7bdc", exit: "#2f9e8a", idle: "#464a5c", accent: "#b3263a" },
      frame: "pointed",
      plaque: "ribbon",
      track: { style: "double", meander: true },
      ending: "gothic-rose",
      marker: "gothic-quatrefoil",
      backdrop: { cover: 0.3, blur: 20, wash: 0.55, texture: "gothic-came" },
      font: "display",
    },
  },
  {
    id: "steampunk",
    pack: steampunkPack,
    summary: "黄铜与铜绿，铆钉角铁、齿轮结局章、压力表标记、铭牌名牌，背景是管道与齿轮。适合蒸汽时代、发明、冒险。",
    tags: ["类型", "机械", "深色"],
    look: {
      mode: "dark",
      palette: { bg: "#1c1612", ink: "#efe2c8", primary: "#c8893a", exit: "#8c6a3f", idle: "#574a3c", accent: "#4f9a86" },
      frame: "chamfer",
      plaque: "steam-plate",
      track: { style: "double", meander: true },
      ending: "steam-gear",
      marker: "steam-gauge",
      backdrop: { cover: 0.35, blur: 18, wash: 0.6, texture: "steam-pipes" },
      font: "display",
    },
  },
  {
    id: "voyage",
    pack: voyagePack,
    summary: "羊皮纸海图，分度边框角饰、罗盘玫瑰结局章、锚形标记、航迹虚线，背景是恒向线与海浪。适合航海、探险、寻宝。",
    tags: ["类型", "航海", "浅色"],
    look: {
      mode: "light",
      palette: { bg: "#efe4c9", ink: "#2b2a26", primary: "#1f5f7a", exit: "#7a9db0", idle: "#bfb08e", accent: "#a6412b" },
      frame: "hairline",
      plaque: "ribbon",
      track: { style: "dashed", meander: true },
      ending: "voyage-compass",
      marker: "voyage-anchor",
      backdrop: { cover: 0.4, blur: 14, wash: 0.7, texture: "voyage-chart" },
      font: "display",
    },
  },
  {
    id: "future",
    pack: futurePack,
    summary: "深空底色、青色界面与琥珀警示，取景角标、刻度、瞄准环结局章、电路走线背景。适合科幻、赛博、太空。",
    tags: ["类型", "科幻", "深色"],
    look: {
      mode: "dark",
      palette: { bg: "#070b14", ink: "#dceaf7", primary: "#36c8f0", exit: "#2a7fa8", idle: "#2b3a4e", accent: "#f0a030" },
      frame: "chamfer",
      plaque: "terminal",
      track: { style: "glow", meander: true },
      ending: "tech-reticle",
      marker: "cursor",
      backdrop: { cover: 0.3, blur: 20, wash: 0.6, texture: "tech-circuit" },
      font: "mono",
    },
  },
  {
    id: "deco",
    pack: decoPack,
    summary: "黑金与翡翠绿，阶梯画框、层叠角线、阶梯名牌、日芒结局章，背景是日出放射与退台楼群。适合爵士年代、都会、侦探。",
    tags: ["欧洲", "20 世纪", "深色"],
    look: {
      mode: "dark",
      palette: { bg: "#10161c", ink: "#f2e8d0", primary: "#d4af37", exit: "#9d8a5a", idle: "#3f4a52", accent: "#2f9b8c" },
      frame: "stepped",
      plaque: "deco-tiered",
      track: { style: "double", meander: true },
      ending: "deco-sunburst",
      marker: "deco-diamond",
      backdrop: { cover: 0.3, blur: 18, wash: 0.6, texture: "deco-sunrise" },
      font: "display",
    },
  },
  {
    id: "deepsea",
    pack: deepseaPack,
    summary: "夜海钢板与一盏灯：冷色的板缝、螺栓与舷窗，暖黄只留给亮着的东西。椭圆舷窗画框、防风灯结局章、铜盔标记。适合海洋、潜航、十九世纪冒险。",
    tags: ["类型", "海洋", "深色"],
    look: {
      mode: "dark",
      // 黄铜是没点亮的线与标签，灯焰是点亮的当前项与主操作；没有第二种暖色
      palette: { bg: "#060b11", ink: "#dfe6ea", primary: "#b3925a", exit: "#7fa9b8", idle: "#2b3b48", accent: "#f2b955" },
      frame: "oval",
      plaque: "sea-plate",
      track: { style: "double", meander: false },
      ending: "sea-lamp",
      marker: "sea-helmet",
      backdrop: { cover: 0.18, blur: 22, wash: 0.6, texture: "sea-snow" },
      font: "serif",
    },
  },
  {
    id: "nautilus",
    pack: nautilusPack,
    summary: "潜艇客厅的深青与旧金：四角内凹的双线铭框、卷草角花、菱形饰钉、铜圈舷窗结局章，主按钮填海青色。适合海洋、十九世纪冒险、复古奇幻。",
    tags: ["类型", "海洋", "深色"],
    look: {
      mode: "dark",
      // 旧金是线与标签，海青是点亮的当前项与主操作（设计稿的「继续」）
      palette: { bg: "#0c1a1b", ink: "#e8e0c6", primary: "#c0a76a", exit: "#5aa39d", idle: "#2a4241", accent: "#2f6e6a" },
      frame: "oval",
      plaque: "nautilus-plate",
      track: { style: "double", meander: false },
      ending: "nautilus-porthole",
      marker: "nautilus-compass",
      backdrop: { cover: 0.3, blur: 18, wash: 0.6, texture: "nautilus-motes" },
      font: "serif",
    },
  },
];

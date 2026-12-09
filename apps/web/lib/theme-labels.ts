/** 作品主题枚举的界面文案（样式面板「微调」用；规格 §4.1） */
export const FRAME_LABELS: Record<string, string> = {
  rounded: "圆角",
  chamfer: "切角",
  hairline: "细线双框",
  glow: "发光",
  arch: "拱形",
  pointed: "尖拱",
  oval: "椭圆",
  stepped: "阶梯",
};

export const PLAQUE_LABELS: Record<string, string> = {
  capsule: "胶囊",
  swallowtail: "燕尾",
  seal: "印章",
  terminal: "终端",
  cartouche: "王名圈",
  ribbon: "飘带",
  plank: "木牌",
  bar: "上下细线",
  notched: "内凹角铭框",
};

export const TRACK_LABELS: Record<string, string> = {
  double: "双线芯",
  glow: "单线发光",
  ink: "墨线",
  dashed: "航迹虚线",
  pixel: "直角像素",
};

export const ENDING_LABELS: Record<string, string> = {
  medallion: "花形",
  seal: "印章",
  hex: "六边形",
  lantern: "灯",
};

export const MARKER_LABELS: Record<string, string> = {
  logo: "起浪",
  seal: "印「此」",
  cursor: "光标",
  dot: "光点",
};

export const TEXTURE_LABELS: Record<string, string> = {
  none: "无",
  ribbon: "丝带",
  mountains: "远山",
  grid: "网格",
  rain: "雨丝",
};

export const FONT_LABELS: Record<string, string> = {
  sans: "无衬线",
  serif: "宋体",
  mono: "等宽",
  display: "西文展示体",
};

export const PALETTE_LABELS: Record<string, string> = {
  bg: "舞台底",
  ink: "文字",
  primary: "主色",
  exit: "出口",
  idle: "闲置",
  accent: "强调",
};

/** 播放器版式（样式面板「播放器」组，ADR-061）；button 的名牌取值沿用 PLAQUE_LABELS */
export const PLAYER_SLOT_LABELS: Record<string, string> = {
  title: "主菜单",
  subtitle: "字幕",
  choices: "选项",
  button: "按钮",
  badge: "新内容角标",
  ending: "结局页",
  panel: "面板",
  controls: "游戏内控件",
  settings: "设置页",
};

export const PLAYER_VALUE_LABELS: Record<string, Record<string, string>> = {
  title: { panel: "经典面板", menu: "左栏菜单", poster: "海报", framed: "铭牌菜单" },
  subtitle: { box: "对白框", caption: "无框字幕", strip: "通栏横条" },
  choices: { card: "整卡", row: "横排", grid: "2×2 网格" },
  button: { rounded: "圆角", ...PLAQUE_LABELS },
  badge: { dot: "圆点" },
  ending: { classic: "经典", seal: "结局章" },
  panel: { glass: "毛玻璃", paper: "纸张", scroll: "卷轴", frame: "画框" },
  controls: { buttons: "分开的按钮", strip: "连成一条" },
  settings: { classic: "经典" },
};

/**
 * 全局节点目录(统一节点画布,见 ADR-080):每种节点只在这里定义一次,三层画布、编辑弹层、自动保存、AI 小秘书都从这里读。
 * 目录按方案是 13 行;「开始 / 结局」是一行两种节点,所以节点引用里的种类有 14 个。
 */

export const NODE_KINDS = [
  "work", "cast", "storyline", "start", "ending", "shot", "beat",
  "image", "video", "sound", "choice", "minigame", "entity", "variable",
] as const;
export type NodeKind = (typeof NODE_KINDS)[number];

/** 家族决定卡片的图标色;结构、尺寸和交互全站一致(ADR-071 浮岛的平台层规则) */
export const FAMILIES = ["narrative", "setting", "asset", "interaction", "logic"] as const;
export type Family = (typeof FAMILIES)[number];

export const FAMILY_LABELS: Record<Family, string> = {
  narrative: "叙事", setting: "设定", asset: "素材", interaction: "交互", logic: "逻辑",
};

export interface KindSpec {
  kind: NodeKind;
  label: string;
  family: Family;
  /** 数据落在哪里(说明用) */
  dataAt: string;
  /** 双击进入下一层画布(剧情线、分镜、结局);它们的属性从选中浮条的「属性」打开 */
  container?: boolean;
  /** 预留给玩法设计,画布上暂不出现 */
  reserved?: boolean;
}

export const KINDS: Record<NodeKind, KindSpec> = {
  work: { kind: "work", label: "作品", family: "narrative", dataAt: "Project.meta" },
  cast: { kind: "cast", label: "主角", family: "setting", dataAt: "selection.candidates" },
  storyline: { kind: "storyline", label: "剧情线", family: "narrative", dataAt: "storylines[]", container: true },
  start: { kind: "start", label: "开始", family: "narrative", dataAt: "剧情图节点" },
  ending: { kind: "ending", label: "结局", family: "narrative", dataAt: "剧情图节点", container: true },
  shot: { kind: "shot", label: "分镜", family: "narrative", dataAt: "shots[] + 剧情图节点", container: true },
  beat: { kind: "beat", label: "节拍", family: "narrative", dataAt: "shot.beats[]" },
  image: { kind: "image", label: "图片", family: "asset", dataAt: "画布板 nodes" },
  video: { kind: "video", label: "视频", family: "asset", dataAt: "素材资产(kind=video)" },
  sound: { kind: "sound", label: "声音", family: "asset", dataAt: "Beat.sounds(第 4 期)" },
  choice: { kind: "choice", label: "选择", family: "interaction", dataAt: "shot.choices[]" },
  minigame: { kind: "minigame", label: "小游戏 / 探索 / QTE", family: "interaction", dataAt: "预留", reserved: true },
  entity: { kind: "entity", label: "设定", family: "setting", dataAt: "codex[]" },
  variable: { kind: "variable", label: "变量", family: "logic", dataAt: "variables[]" },
};

// ---------- 编辑弹层:一个外壳,四档宽度,15 种编辑器 ----------

export const EDITOR_WIDTHS = {
  /** 三栏宽:节拍、选择(高频字段多) */
  wide: { width: 1200, left: 300 },
  /** 三栏 */
  three: { width: 1040, left: 280 },
  /** 两栏:没有高频字段,中栏收起 */
  two: { width: 880, left: null },
  /** 只读:出口与入口、设定引用、变量引用 */
  readonly: { width: 720, left: null },
} as const;
export type EditorWidth = keyof typeof EDITOR_WIDTHS;
/** 连接栏固定宽度 */
export const CONNECTION_COLUMN_WIDTH = 260;

export const EDITORS = {
  beat: { width: "wide", label: "节拍" },
  choice: { width: "wide", label: "选择" },
  imageAi: { width: "three", label: "图片 · AI 生成" },
  imageFile: { width: "two", label: "图片 · 文件" },
  video: { width: "two", label: "视频" },
  sound: { width: "three", label: "声音" },
  minigame: { width: "three", label: "小游戏" },
  shotProps: { width: "three", label: "本镜属性" },
  portal: { width: "readonly", label: "出口 / 入口" },
  entityRef: { width: "readonly", label: "设定 · 引用" },
  variableRef: { width: "readonly", label: "变量 · 引用" },
  work: { width: "three", label: "作品" },
  cast: { width: "three", label: "主角" },
  storyline: { width: "two", label: "剧情线" },
  variable: { width: "three", label: "变量" },
} as const satisfies Record<string, { width: EditorWidth; label: string }>;
export type EditorId = keyof typeof EDITORS;

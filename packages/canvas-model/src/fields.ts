/**
 * 字段登记:目录里每个可改的字段登记四样(在弹层里属于哪一块、喂不喂给提示词、能不能翻译、改它用哪个操作)。
 * 弹层排版、提示词拼装、译文行和自动保存都从这份登记读,不在页面里各写一套。
 * 字段名就是操作里的 field:目标对象上的键,结局信息这种小对象用一层点分(ending.tone)。
 */

/** 操作能改的对象:分镜本身、节拍、台词、选择卡、选项;画布板上的节点、一拍的画面输入与生成设置(第 2A 期) */
export const TARGET_KINDS = ["shot", "beat", "line", "choice", "option", "node", "beatBoard"] as const;
export type TargetKind = (typeof TARGET_KINDS)[number];

/**
 * body = 主体(左栏上);low = 低频设置(左栏下列表);high = 高频字段(中栏);wire = 由画布上的连线决定,弹层里只显示;
 * view = 视图态(草稿节点的位置),后写赢,不参与冲突判断
 */
export type FieldZone = "body" | "low" | "high" | "wire" | "view";

export interface FieldSpec {
  field: string;
  label: string;
  zone: FieldZone;
  /** 喂给视频提示词(第 2B 期现拼提示词时读) */
  prompt?: boolean;
  /** 可翻译:和翻译页是同一批条目(ADR-074) */
  translatable?: boolean;
}

export const FIELDS: Record<TargetKind, readonly FieldSpec[]> = {
  shot: [
    { field: "title", label: "名称", zone: "body", translatable: true },
    { field: "intent", label: "导演意图", zone: "high" },
    { field: "summary", label: "玩家看到的简介", zone: "high", translatable: true },
    { field: "chapter", label: "所属章节", zone: "low" },
    { field: "effects", label: "进入时效果", zone: "low" },
    { field: "ending.tone", label: "结局基调", zone: "low" },
    { field: "ending.hint", label: "未达成提示", zone: "low", translatable: true },
    { field: "ending.hintShot", label: "关键选择", zone: "low" },
    { field: "ending.recap", label: "结算", zone: "low" },
    { field: "echoes", label: "回响", zone: "low", translatable: true },
    { field: "bgm", label: "配乐", zone: "low" },
  ],
  beat: [
    { field: "durationMs", label: "时长", zone: "low", prompt: true },
    { field: "shotSize", label: "镜位", zone: "low", prompt: true },
    { field: "cameraMove", label: "运镜", zone: "low", prompt: true },
    { field: "cameraMoveNote", label: "运镜补充", zone: "low", prompt: true },
    { field: "transition", label: "过渡", zone: "low" },
    { field: "lighting", label: "光影", zone: "low", prompt: true },
    { field: "card", label: "题卡", zone: "low", translatable: true },
    { field: "description", label: "情节", zone: "high", prompt: true },
    { field: "sfx", label: "音效", zone: "high", prompt: true },
    { field: "videoprompt", label: "视频提示词", zone: "high" },
    { field: "video", label: "指定视频", zone: "wire" },
  ],
  line: [
    { field: "speaker", label: "说话人", zone: "high", prompt: true },
    { field: "text", label: "台词", zone: "high", prompt: true, translatable: true },
    { field: "voice", label: "配音", zone: "high" },
  ],
  choice: [
    { field: "narration", label: "弹卡叙述", zone: "high", translatable: true },
    { field: "anchorBeat", label: "弹出时机", zone: "wire" },
    { field: "idle", label: "待机画面", zone: "low" },
  ],
  option: [
    { field: "label", label: "选项文案", zone: "high", translatable: true },
    { field: "goto", label: "去向", zone: "wire" },
    { field: "effects", label: "效果", zone: "high" },
    { field: "condition", label: "出现条件", zone: "high" },
    { field: "lockedDisplay", label: "锁定时怎么显示", zone: "low" },
    { field: "lockedHint", label: "锁定提示", zone: "low", translatable: true },
    { field: "revisit", label: "问询", zone: "high" },
  ],
  node: [
    { field: "asset", label: "文件", zone: "body" },
    { field: "picked", label: "挑中的图", zone: "body" },
    { field: "owner", label: "归属", zone: "low" },
    { field: "count", label: "每轮张数", zone: "low" },
    { field: "modelId", label: "图片模型", zone: "low" },
    { field: "prompt", label: "画面提示词", zone: "high" },
    { field: "refs", label: "参考图", zone: "wire" },
    { field: "refsRemoved", label: "移除的自动参考", zone: "wire" },
    { field: "at", label: "位置", zone: "view" },
  ],
  beatBoard: [
    { field: "first", label: "首帧", zone: "wire" },
    { field: "last", label: "尾帧", zone: "wire" },
    { field: "refs", label: "参考图", zone: "wire" },
    { field: "prefer", label: "首尾帧与参考图用哪边", zone: "low" },
    { field: "gen", label: "本拍生成设置", zone: "low" },
  ],
};

export function fieldSpec(target: TargetKind, field: string): FieldSpec | undefined {
  return FIELDS[target].find((f) => f.field === field);
}

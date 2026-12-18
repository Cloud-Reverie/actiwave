/**
 * 首批内容迁移的第 2B 期步骤:拍上的旧提示词转成新形状(方案「提示词怎么转」),以及后台对旧 skill 的自定义。
 *
 * 旧形状 {shotPrompt, motionPrompt, origin: template | ai, edited}:两段共用一个「改过」标记。
 * - 模板生成、没改过:两段都删掉,回到跟随剧本;
 * - AI 写、没改过:记成 AI 写,指纹留空(不标「剧本已改」);
 * - 改过:两段都记成自己写(分不清改的是哪段,宁可多留)。
 * 空的那一段不存,超过上限的截断。视频提示词(motionPrompt)写回拍上;首帧提示词(shotPrompt)交给首帧那一步
 * (first-frames.ts),放到首帧口上的 AI 图片节点。旧数据没有记写入时间:分镜里的填这一镜的最后修改时间,
 * 源快照里的填发布时间。已经是新形状的不动。纯函数,读写库在 storyboard-rework.ts。
 */
import { PROMPT_TEXT_MAX, type GenPrompt } from "@actiwave/dsl";

interface OldBeatPrompt {
  shotPrompt: string;
  motionPrompt: string;
  origin: "template" | "ai";
  edited: boolean;
}

/** 旧形状的拍级提示词(新形状带 src,不算) */
export function oldPromptOf(v: unknown): OldBeatPrompt | undefined {
  if (!v || typeof v !== "object" || "src" in v) return undefined;
  const o = v as Record<string, unknown>;
  if (o.origin !== "template" && o.origin !== "ai") return undefined;
  return {
    shotPrompt: typeof o.shotPrompt === "string" ? o.shotPrompt : "",
    motionPrompt: typeof o.motionPrompt === "string" ? o.motionPrompt : "",
    origin: o.origin,
    edited: o.edited === true,
  };
}

/** 旧提示词的一段转成新形状;不存的返回 prompt 为空 */
export function convertOldPrompt(text: string, old: Pick<OldBeatPrompt, "origin" | "edited">, writtenAt: string): { prompt?: GenPrompt; truncated: boolean } {
  const trimmed = text.trim();
  const src = old.edited ? "mine" : old.origin === "ai" ? "ai" : null;
  if (!trimmed || !src) return { truncated: false };
  const clipped = trimmed.slice(0, PROMPT_TEXT_MAX);
  return { prompt: { src, text: clipped, writtenAt }, truncated: clipped.length < trimmed.length };
}

/**
 * 一镜(已经补齐拍 id 的原始内容)里各拍的旧提示词:视频提示词按新形状写回拍上,首帧提示词按拍 id 交出去。
 * 不改入参;没有旧提示词时原样返回。
 */
export function splitBeatPrompts(raw: unknown, writtenAt: string): { next: unknown; framePrompts: Map<string, GenPrompt>; rules: string[] } {
  const framePrompts = new Map<string, GenPrompt>();
  const rules: string[] = [];
  const beats = raw && typeof raw === "object" ? (raw as { beats?: unknown }).beats : undefined;
  if (!Array.isArray(beats) || !beats.some((b) => b && typeof b === "object" && oldPromptOf((b as { videoprompt?: unknown }).videoprompt))) {
    return { next: raw, framePrompts, rules };
  }
  const nextBeats = beats.map((b) => {
    if (!b || typeof b !== "object") return b;
    const beat = b as Record<string, unknown>;
    const old = oldPromptOf(beat.videoprompt);
    if (!old) return b;
    const { videoprompt: _old, ...rest } = beat;
    const video = convertOldPrompt(old.motionPrompt, old, writtenAt);
    const frame = convertOldPrompt(old.shotPrompt, old, writtenAt);
    if (video.truncated || frame.truncated) rules.push("提示词超过上限,截断");
    if (frame.prompt && typeof beat.id === "string") framePrompts.set(beat.id, frame.prompt);
    if (!video.prompt && !frame.prompt) rules.push(old.edited || old.origin === "ai" ? "空的旧提示词去掉" : "模板生成没改过的旧提示词去掉,回到跟随剧本");
    if (video.prompt) rules.push(video.prompt.src === "ai" ? "视频提示词记成 AI 写" : "视频提示词记成自己写");
    return video.prompt ? { ...rest, videoprompt: video.prompt } : rest;
  });
  return { next: { ...(raw as object), beats: nextBeats }, framePrompts, rules };
}

/** 后台对 skill 的自定义(c_llm_skills 一行里迁移要看的几列) */
export interface SkillOverrideRow {
  skill: string;
  system_prompt: string | null;
  system_output: string | null;
  user_template: string | null;
  format: string | null;
  json_field_descs: Record<string, string> | null;
  example_pos: string | null;
  example_neg: string | null;
}

/** 新的写提示词 skill 用户消息里多出来的变量,自定义的模板里没有就补在末尾 */
const ADDED_TEMPLATE_LINES: ReadonlyArray<[string, string]> = [
  ["tone", "结局基调:{{tone}}"],
  ["limit", "字数上限:{{limit}} 字"],
  ["draft", "创作者的草稿:{{draft}}"],
];

/**
 * 旧的 shot.beat.videoprompt 自定义拆开(方案「要转的存放处 · 后台对 skill 的自定义」):以前一个 skill 用 JSON 同时出
 * 两段,现在视频提示词和画面提示词各一个 skill、直接输出正文。
 * - 字段级描述里出图那段(shotPrompt)搬到新的 shot.beat.imageprompt 的产物描述(新 skill 已经有自定义的不动);
 *   视频那段(motionPrompt)成为 shot.beat.videoprompt 的产物描述(已经自定义过产物描述的不动)。
 * - 字段级描述、JSON 格式覆盖去掉;拆分前的整段自定义和按 JSON 写的正反例不再适用,去掉。
 * - 自定义过的用户消息模板保留,末尾补上新加的变量(结局基调、字数上限、草稿)。
 * 返回要写回的旧行、要新建的出图行(没有就是 undefined)和命中的规则;没有要改的返回 undefined。
 */
export function splitPromptSkillOverride(
  old: SkillOverrideRow,
  imageExists: boolean,
): { video: SkillOverrideRow; image?: { skill: string; system_output: string }; rules: string[] } | undefined {
  const rules: string[] = [];
  const video: SkillOverrideRow = { ...old };
  const descs = old.json_field_descs ?? {};
  let image: { skill: string; system_output: string } | undefined;
  if (descs.shotPrompt?.trim()) {
    if (!imageExists) {
      image = { skill: "shot.beat.imageprompt", system_output: descs.shotPrompt.trim() };
      rules.push("出图那段自定义搬到 shot.beat.imageprompt");
    } else rules.push("shot.beat.imageprompt 已经有自定义,出图那段不搬");
  }
  if (descs.motionPrompt?.trim() && !old.system_output?.trim()) {
    video.system_output = descs.motionPrompt.trim();
    rules.push("视频那段自定义成为产物描述");
  }
  if (old.json_field_descs !== null) video.json_field_descs = null;
  if (old.format === "json") {
    video.format = null;
    rules.push("JSON 格式覆盖去掉");
  }
  if (old.system_prompt !== null) {
    video.system_prompt = null;
    rules.push("拆分前的整段自定义去掉");
  }
  for (const key of ["example_pos", "example_neg"] as const) {
    if (old[key]?.includes("shotPrompt")) {
      video[key] = null;
      rules.push("按 JSON 写的正反例去掉");
    }
  }
  if (old.user_template?.trim()) {
    const missing = ADDED_TEMPLATE_LINES.filter(([v]) => !old.user_template!.includes(`{{${v}}}`)).map(([, line]) => line);
    if (missing.length) {
      video.user_template = [old.user_template.replace(/\s+$/, ""), ...missing].join("\n");
      rules.push("自定义的用户消息模板补上新变量");
    }
  }
  const changed = JSON.stringify(video) !== JSON.stringify(old) || image !== undefined;
  return changed ? { video, ...(image ? { image } : {}), rules } : undefined;
}

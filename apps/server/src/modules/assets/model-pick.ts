/**
 * 生成用哪个模型(ADR-082、ADR-083、ADR-092):画布板上的生成和设定图共用一套规则。
 * 创作者点名的模型不会被悄悄换掉(不能用就拦下来,让创作者换);没点名用技能调用顺序里第一个能用的。
 */
import { and, eq } from "drizzle-orm";
import { cAiChannels, cAiModels, type CAiChannelRow, type CAiModelRow } from "@actiwave/db";
import { channelCooling, firstUsable, loadSkillPlan, namedModelProblem, type SkillPlan } from "@actiwave/db/ai";
import { skillLabel } from "@actiwave/db/skills";
import { imageCapabilitiesOf } from "@actiwave/generation";
import { db } from "../../infra/db/client";
import type { CodexLinkService } from "../codex-link/codex-link.service";
import { CREATOR_LOCAL, LOCAL_IMAGE_MODEL } from "../codex-link/local-text";
import { LOCAL_IMAGE_REFS } from "../codex-link/local-image";

export interface ModelPick {
  /** 模型标识 */
  key: string;
  /** 创作者点名的(这一拍、作品默认、节点或这张图上选的);跟着技能默认走的为 false,调用时渠道没收下可以换下一个(ADR-083) */
  named: boolean;
  /** 显示名 */
  label: string;
  /** 渠道协议、上游模型名(查能力表用) */
  protocol: string;
  upstream: string;
  /** 在创作者自己电脑上出(我的 Codex,ADR-092 第三期):用 Codex 的哪个模型和思考强度(null = Codex 默认) */
  local?: { model: string | null; effort: string | null };
}

export type ImageModelPick = ModelPick & {
  /** 收几张参考图 */
  subjectRefs: number;
  /** 提示词字数上限;认不出的渠道没有 */
  maxPromptChars?: number;
};

/**
 * 谁发起的这次出图(选不选本机要看创作者的设置);小秘书发起的带那一轮的 id(按那个对话用哪边的模型),
 * platform = 确认卡上选了平台模型
 */
export interface Caller { userId?: string; origin?: "manual" | "batch" | "assistant"; runId?: string; platform?: boolean }

/** 按标识取某个模态的模型和它的渠道;不在了返回 undefined */
export async function modelRow(key: string, modality: "image" | "video") {
  const [row] = await db.select({ model: cAiModels, channel: cAiChannels }).from(cAiModels)
    .innerJoin(cAiChannels, eq(cAiChannels.id, cAiModels.channelId))
    .where(and(eq(cAiModels.key, key), eq(cAiModels.modality, modality))).limit(1);
  return row;
}

/**
 * 选中的模型能不能用(ADR-082、ADR-083):who 是「这一拍选的」「作品默认的」「这个节点选的」「这张图选的」。
 * 创作者点名的模型不会被悄悄换掉:不在了、下线了、不在技能的模型顺序里、没开放就拦下来,让创作者换一个。
 */
export function modelProblem(row: { model: CAiModelRow; channel: CAiChannelRow } | undefined, who: string, kind: "视频" | "出图", plan: SkillPlan): string | null {
  if (!row) return `${who}${kind}模型已经不在了,请换一个模型`;
  const { model, channel } = row;
  if (model.scope === "offline" || !channel.enabled) return `${who}${kind}模型「${model.name}」已下线,请换一个模型`;
  if (namedModelProblem(model, [plan])) return `${who}${kind}模型「${model.name}」不能用于「${skillLabel(plan.skill)}」,请换一个模型`;
  if (channelCooling(channel)) return `${who}${kind}模型「${model.name}」暂时不可用,请稍后再试或换一个模型`;
  return null;
}

/**
 * 不点名时用技能调用顺序里第一个能用的模型(ADR-083);受理时同样这么挑,调用时渠道没收下请求再换下一个。
 * 技能没配模型、都不能用时给出拦下的原因。
 */
export function skillPick(plan: SkillPlan, kind: "视频" | "出图"): { model: CAiModelRow; channel: CAiChannelRow } | { blocked: string } {
  if (!plan.order.length) return { blocked: `后台还没有给「${skillLabel(plan.skill)}」配置${kind}模型` };
  return firstUsable(plan.order) ?? { blocked: `「${skillLabel(plan.skill)}」的${kind}模型暂时都不可用,请稍后再试` };
}

/**
 * 出图模型:点名了就用它(不能用时拦下来让创作者换),否则技能调用顺序里第一个能用的。
 * 我的 Codex(ADR-092 第三期):点名了它、或者没点名而创作者开着「创作时默认使用我的 Codex」并且能用,就在创作者电脑上出;
 * 选了它却用不了时拦下(不换成平台模型);「改用平台模型」当作没选。
 * 小秘书发起的(第四期)按那个对话:对话选了平台模型当作没选;选了我的 Codex 时用不了也拦下。
 * who:点名的模型出问题时怎么称呼(「这个节点选的」「这张图选的」)。
 */
export async function pickImageModel(codexLink: CodexLinkService, skill: string, chosen: string | undefined, who: string, caller: Caller = {}): Promise<ImageModelPick | { blocked: string }> {
  if (!chosen || chosen === LOCAL_IMAGE_MODEL) {
    const named = chosen === LOCAL_IMAGE_MODEL;
    const route = await codexLink.imageRoute(caller.userId, skill, { named, origin: caller.origin, originRef: caller.runId, platform: caller.platform });
    if (route && "unusable" in route) {
      return { blocked: named ? `${who}出图模型「我的 Codex」用不了：${route.unusable}` : `这次对话使用「我的 Codex」，但它现在出不了图：${route.unusable}` };
    }
    if (route) {
      return { key: LOCAL_IMAGE_MODEL, named: true, label: "我的 Codex（本机）", protocol: CREATOR_LOCAL, upstream: LOCAL_IMAGE_MODEL,
        subjectRefs: LOCAL_IMAGE_REFS, local: { model: route.codexModel, effort: route.effort } };
    }
    if (named) chosen = undefined;
  }
  const plan = await loadSkillPlan(db, skill, "image");
  let row: { model: CAiModelRow; channel: CAiChannelRow };
  if (chosen) {
    const hit = await modelRow(chosen, "image");
    const problem = modelProblem(hit, who, "出图", plan);
    if (problem) return { blocked: problem };
    row = hit!;
  } else {
    const pick = skillPick(plan, "出图");
    if ("blocked" in pick) return pick;
    row = pick;
  }
  const { model, channel } = row;
  const caps = imageCapabilitiesOf(channel.protocol, model.upstream);
  // 认不出的渠道协议按不收参考图算:不发送自动参考,手动的会先问
  return { key: model.key, named: Boolean(chosen), label: model.name, protocol: channel.protocol, upstream: model.upstream,
    subjectRefs: caps?.subjectRefs ?? 0, ...(caps ? { maxPromptChars: caps.maxPromptChars } : {}) };
}

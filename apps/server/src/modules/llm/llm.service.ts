/**
 * LLM 模块(ADR-019):技能的模型选择与执行 + 创作端可选模型列表 + 后台技能页(ADR-083)。
 * 渠道与模型的后台管理在 ./ai-config.service.ts(ADR-082);密钥 AES-256-GCM 加密落库,只写不读。
 * 技能清单在 @actiwave/db/skills,文本技能的提示词默认值和变量逻辑在 ./skills.ts;后台在 c_ai_skill_settings
 * 配模型顺序、默认模型、创作者能否自选、参数和提示词覆盖。
 */
import { BadRequestException, Injectable, NotFoundException, ServiceUnavailableException } from "@nestjs/common";
import {
  createChatProvider,
  degradeChatRequest,
  generateStructured,
  supportsChat,
  type ChatMessage,
  type ChatRequest,
  type LLMProvider,
  type TokenUsage,
} from "@actiwave/llm";
import type { ZodType } from "zod";
import { cAiChannels, cAiModels, cAiPlanPools, cAiPlans, cAiPoolTypes, cAiSkillModels, cAiSkillSettings, cProjects,
  type CAiChannelRow, type CAiControlRow, type CAiModelRow, type CAiSkillSettingsRow } from "@actiwave/db";
import { channelCooling, isNotAccepted, loadSkillPlan, modelDiscount, modelUnavailable, namedModelProblem, saleOf, type SkillModel } from "@actiwave/db/ai";
import { freezeModel } from "@actiwave/db/budget";
import { pickOrder, readControl } from "@actiwave/db/credits";
import { discounted, formatPoints, priceAmount, type PriceTable } from "@actiwave/db/price";
import { SKILL_CATALOG, skillLabel, skillOf } from "@actiwave/db/skills";
import { log } from "../../common/log";
import { db } from "../../infra/db/client";
import { and, asc, desc, eq, inArray, isNull, sql } from "drizzle-orm";
import { IMAGESET_SKILL_OF_TYPE, SKILLS, buildMessages, type SkillDef } from "./skills";
import { QuotaService, type CallOwner, type MeteredRoute } from "./quota.service";
import { decryptApiKey, modelKnown } from "./ai-config.service";
import { contextLimitsOf, type ContextLimits } from "./context-window";
import { imageCapabilitiesOf, videoCapabilitiesOf } from "@actiwave/generation";
import { CodexLinkService, type LocalRoute } from "../codex-link/codex-link.service";
import { CREATOR_LOCAL, LOCAL_IMAGE_MODEL, LOCAL_TEXT_MODEL } from "../codex-link/local-text";
import { LOCAL_IMAGE_REFS } from "../codex-link/local-image";
import { generationSlots } from "../../common/generation-stream";
import type { AiSkillInfo, AiSkillUpdateInput, CodexLinkFallback, ImageModelOption, ImageModelsQuery, TextModelOption, VideoModelOption } from "@actiwave/api";

/** 写一次提示词的常见用量(估价用,没有实测):输入约 2500 token,输出约 1500 token */
export const PROMPT_WRITE_INPUT_TOKENS = 2500;
export const PROMPT_WRITE_OUTPUT_TOKENS = 1500;

export { decryptApiKey, encryptApiKey, maskApiKey } from "./ai-config.service";

/** 模型现在的售价价目(千分之一点):已经出过版本的用模型上存的,还没出过的按现在的设置算 */
export function saleTable(model: CAiModelRow, channel: Pick<CAiChannelRow, "currency">, control: Pick<CAiControlRow, "saleCoefficientPermille" | "usdRatePermille">): PriceTable {
  return model.sale.length ? model.sale : saleOf(model, channel.currency, control);
}

/** 一次文本调用的一个候选模型:按技能的调用顺序排,渠道确定没收下请求时换下一个(ADR-083) */
export interface ChatCandidate extends MeteredRoute {
  /** 上游模型名(调渠道时传的 model) */
  model: string;
  /** 模型的显示名 */
  name: string;
}

/** 能交给创作者 Codex 的技能模态(ADR-092):文字(含小秘书)和出图 */
const localCapable = (modality: string) => modality === "chat" || modality === "image";

/** 这个候选是创作者本机(ADR-092):不占服务器的生成并发名额,不记渠道健康,失败直接释放 */
export const isLocal = (c: Pick<MeteredRoute, "context">) => c.context.protocol === CREATOR_LOCAL;

/** 小秘书内核的一个候选模型(ADR-086):计费用的身份和冻结上下文,加上发请求要的协议、地址、上游模型名和密钥 */
export interface KernelCandidate extends Pick<MeteredRoute, "channelId" | "modelKey" | "context"> {
  name: string;
  protocol: string;
  baseUrl: string;
  upstream: string;
  apiKey: string;
  /** 实际用的上下文长度和压缩阈值(ADR-093) */
  limits: ContextLimits;
}

/** 提示词覆盖层(c_ai_skill_settings 的提示词列,null = 用代码默认) */
export type PromptOverride = Pick<CAiSkillSettingsRow, "systemBackground" | "systemOutput" | "systemForbidden" | "jsonFieldDescs" |
  "examplePos" | "exampleNeg" | "userTemplate" | "format">;

@Injectable()
export class LlmService {
  constructor(private readonly quota: QuotaService, private readonly codexLink: CodexLinkService) {}

  /** 归属校验 + skill 上下文:返回作品叙事根/画风(controller 注入 input,skill variables 按需消费) */
  async ownedProjectContext(
    user: { id: string },
    projectId: string,
  ): Promise<{ title: string; synopsis: string | null; stylePrompt: string | null }> {
    const rows = await db
      .select({ title: cProjects.title, synopsis: cProjects.synopsis, stylePrompt: cProjects.stylePrompt })
      .from(cProjects)
      .where(and(eq(cProjects.id, projectId), eq(cProjects.ownerId, user.id)))
      .limit(1);
    if (!rows[0]) throw new NotFoundException("作品不存在(或不属于你)");
    return rows[0];
  }

  /**
   * 一次文本调用的候选模型(ADR-083),按调用顺序。modelKey 是创作者点名的模型(写提示词时选的):
   * 只用它,要在技能的模型顺序里、并且是默认模型或开放给创作者;已下线、渠道冷却时不受理(创作者换一个)。
   * 不点名时是技能调用顺序里现在能用的全部(默认排第一):调用时渠道确定没收下请求就换下一个。
   */
  async chatCandidates(skill: string, opts: { modelKey?: string; userId?: string; projectId?: string | null; origin?: CallOwner["origin"]; originRef?: string; platform?: boolean } = {}): Promise<ChatCandidate[]> {
    // 创作者本机(ADR-092):点名「我的 Codex」或按设置默认走本机时只有这一个候选,失败不换平台模型;
    // 小秘书发起的按那个对话用哪边(originRef = 那一轮);platform = 确认卡上选了平台模型
    const named = opts.modelKey === LOCAL_TEXT_MODEL;
    const local = await this.codexLink.textRoute(opts.userId, skill, { named, origin: opts.origin, originRef: opts.originRef, platform: opts.platform });
    if (local) {
      return [{
        provider: this.codexLink.localTextProvider(local, { userId: opts.userId!, skill, projectId: opts.projectId ?? null }),
        channelId: local.channel.id, modelKey: local.model.key, context: freezeModel(local.model, local.channel),
        model: local.codexModel ?? "", name: local.model.name,
      }];
    }
    // 「改用平台模型」或小秘书发起时,点名的「我的 Codex」当作没点名
    if (named) opts = { ...opts, modelKey: undefined };
    const plan = await loadSkillPlan(db, skill, "chat");
    const rate = (await readControl(db)).usdRatePermille;
    if (opts.modelKey) {
      const [row] = await db
        .select({ model: cAiModels, channel: cAiChannels })
        .from(cAiModels)
        .innerJoin(cAiChannels, eq(cAiChannels.id, cAiModels.channelId))
        .where(eq(cAiModels.key, opts.modelKey))
        .limit(1);
      if (!row || row.model.modality !== "chat" || !supportsChat(row.channel.protocol)) throw new BadRequestException("所选的文本模型不存在,请换一个模型");
      const unavailable = modelUnavailable(row.model, row.channel);
      if (unavailable) {
        if (channelCooling(row.channel)) throw new ServiceUnavailableException(unavailable);
        throw new BadRequestException(unavailable);
      }
      const pickWith = skillOf(skill)?.pickWith;
      const problem = namedModelProblem(row.model, pickWith ? [plan, await loadSkillPlan(db, pickWith, "chat")] : [plan]);
      if (problem) throw new BadRequestException(problem);
      return [this.candidate(row, rate)];
    }
    // 没配置模型用 404:调用方(起草、主题等)据此提示「暂未开放」
    if (!plan.order.length) throw new NotFoundException(`技能「${skillLabel(skill)}」还没有配置文本模型(后台「技能」)`);
    const usable = plan.order.filter((m) => !modelUnavailable(m.model, m.channel) && supportsChat(m.channel.protocol));
    if (!usable.length) throw new ServiceUnavailableException(`技能「${skillLabel(skill)}」暂时没有可用的文本模型,请稍后再试`);
    return usable.map((m) => this.candidate(m, rate));
  }

  /**
   * 「我的 Codex」失败时可以改用的平台模型(ADR-092):技能调用顺序里现在能用的第一个(默认排第一),
   * 点数按常见用量(输入约 2500、输出约 1500 token)估。没有可用的平台模型时 model 为 null。
   */
  async platformFallback(skill: string): Promise<CodexLinkFallback> {
    if (!SKILLS[skill]) throw new NotFoundException(`未知 skill "${skill}"`);
    const plan = await loadSkillPlan(db, skill, "chat");
    const first = plan.order.find((m) => !modelUnavailable(m.model, m.channel) && supportsChat(m.channel.protocol));
    if (!first) return { model: null };
    const est = estimatePoints(saleTable(first.model, first.channel, await readControl(db)), modelDiscount(first.model),
      { inputTokens: PROMPT_WRITE_INPUT_TOKENS, outputTokens: PROMPT_WRITE_OUTPUT_TOKENS });
    return { model: { name: first.model.name, estimateMpt: est?.mpt ?? null, estimateListMpt: est?.listMpt ?? null } };
  }

  /** 文字生成的并发名额(ADR-041,4 个):这次会走创作者本机的不占(ADR-092);返回释放函数 */
  async textSlot(skill: string, owner: { userId?: string; origin?: CallOwner["origin"]; originRef?: string; platform?: boolean }, signal?: AbortSignal): Promise<() => void> {
    if (await this.codexLink.textRoute(owner.userId, skill, { origin: owner.origin, originRef: owner.originRef, platform: owner.platform }).catch(() => null)) return () => undefined;
    return generationSlots.acquire(signal);
  }

  /**
   * 小秘书内核用的候选模型(ADR-086):技能调用顺序里现在能用、协议在 protocols 里的,默认排第一。
   * 内核不经 LLMProvider,这里只给模型身份、冻结的上下文、地址和解密后的密钥(只交给内核发请求,不落库不打日志)。
   */
  async kernelCandidates(skill: string, protocols: ReadonlySet<string>): Promise<KernelCandidate[]> {
    const plan = await loadSkillPlan(db, skill, "chat");
    if (!plan.order.length) throw new NotFoundException(`技能「${skillLabel(skill)}」还没有配置文本模型(后台「技能」)`);
    const usable = plan.order.filter((m) => !modelUnavailable(m.model, m.channel) && protocols.has(m.channel.protocol));
    if (!usable.length) {
      const supported = plan.order.some((m) => protocols.has(m.channel.protocol));
      throw new ServiceUnavailableException(supported
        ? `技能「${skillLabel(skill)}」暂时没有可用的文本模型,请稍后再试`
        : `技能「${skillLabel(skill)}」的模型所在渠道小秘书还接不了(目前支持 ${[...protocols].join("、")})`);
    }
    const rate = (await readControl(db)).usdRatePermille;
    return usable.map(({ model, channel }) => ({
      channelId: channel.id, modelKey: model.key, context: freezeModel(model, channel, rate), name: model.name,
      protocol: channel.protocol, baseUrl: channel.baseUrl, upstream: model.upstream, apiKey: decryptApiKey(channel.apiKeyEnc),
      limits: contextLimitsOf(model, channel.protocol),
    }));
  }

  /** 小秘书走我的 Codex 时唯一的候选(ADR-092 第四期):「创作者本机」渠道的文字模型,upstream 记 Codex 用的模型 */
  async localKernelCandidate(route: LocalRoute): Promise<KernelCandidate> {
    const rate = (await readControl(db)).usdRatePermille;
    return {
      channelId: route.channel.id, modelKey: route.model.key, context: freezeModel(route.model, route.channel, rate), name: route.model.name,
      protocol: route.channel.protocol, baseUrl: "", upstream: route.codexModel ?? route.model.upstream, apiKey: "",
      limits: contextLimitsOf(route.model, route.channel.protocol),
    };
  }

  private candidate({ model, channel }: SkillModel, usdRatePermille: number): ChatCandidate {
    return {
      provider: this.instantiate(channel.protocol, channel.baseUrl, channel.apiKeyEnc),
      channelId: channel.id,
      modelKey: model.key,
      context: freezeModel(model, channel, usdRatePermille),
      model: model.upstream,
      name: model.name,
    };
  }

  /**
   * 按候选顺序调用(ADR-083):渠道确定没收下请求(连不上、429、5xx)时换下一个,别的错误原样抛出。
   * attempt 自己负责预占和结算(计量 provider);被换掉的那次预占已经释放。
   */
  async withCandidates<T>(skill: string, candidates: ChatCandidate[], signal: AbortSignal | undefined, attempt: (c: ChatCandidate) => Promise<T>): Promise<T> {
    for (let i = 0; ; i++) {
      const c = candidates[i]!;
      try {
        return await attempt(c);
      } catch (err) {
        if (i + 1 >= candidates.length || signal?.aborted || !isNotAccepted(err)) throw err;
        log.warn(`技能「${skillLabel(skill)}」的模型 ${c.name} 没收下请求,换 ${candidates[i + 1]!.name}`, {
          skill, from: c.modelKey, to: candidates[i + 1]!.modelKey, error: err instanceof Error ? err.message : String(err),
        });
      }
    }
  }

  /** 一次文本调用的请求:提示词按技能覆盖层拼装,参数取技能设置(没设用代码默认);不支持看图的模型去掉附图 */
  chatRequest(skill: string, c: ChatCandidate, settings: CAiSkillSettingsRow | null, input: Record<string, unknown>, signal?: AbortSignal):
    { req: ChatRequest; imagesUsed: boolean } {
    const def = SKILLS[skill]!;
    const vision = c.provider.capabilities().vision === true;
    const wanted = def.images?.(input).length ?? 0;
    if (!vision && wanted) log.warn(`skill "${skill}" 模型 ${c.model} 不支持图片输入,已只用文字`, { skill, model: c.model });
    const messages: ChatMessage[] = buildMessages(def, settings, { ...input, ...(vision ? {} : { images: [] }) });
    const req = this.fitRequest(c.provider, c.model, skill, {
      model: c.model,
      signal,
      messages,
      maxTokens: settings?.maxTokens ?? def.maxTokens,
      temperature: settings?.temperature != null ? settings.temperature / 100 : def.temperature,
      ...(def.effort ? { effort: def.effort } : {}),
    });
    return { req, imagesUsed: vision && wanted > 0 };
  }

  /** 工厂装配(ADR-031:switch 下沉 @actiwave/llm;未知协议维持 400 语义) */
  private instantiate(protocol: string, baseUrl: string, apiKeyEnc: string): LLMProvider {
    const apiKey = decryptApiKey(apiKeyEnc);
    try {
      return createChatProvider(protocol, { apiKey, baseUrl });
    } catch (err) {
      throw new BadRequestException(err instanceof Error ? err.message : `未知的渠道协议 "${protocol}"`);
    }
  }

  /** 按模型能力适配请求参数(ADR-031);chat 无任务资产,降级仅 warn 日志留痕 */
  fitRequest(provider: LLMProvider, model: string, skill: string, req: ChatRequest): ChatRequest {
    const { request, degradations } = degradeChatRequest(req, provider.capabilities());
    if (degradations.length) {
      log.warn(`skill "${skill}" 模型 ${model} 参数降级: ${degradations.map((d) => `${d.field} ${d.from}→${d.to}`).join("; ")}`, { skill, model });
    }
    return request;
  }

  /**
   * 创作端某个技能能选的模型(ADR-083):技能模型顺序里的默认模型,加上开放给创作者的(技能允许自选时),
   * 再加上已下线的(标 offline,选择器只在作品还选着它时显示成灰色「（已下线）」)。默认排第一,其余按模型顺序。
   */
  private async creatorModels(modality: "chat" | "image" | "video", skill: string) {
    const plan = await loadSkillPlan(db, skill, modality);
    const defaultKey = plan.settings?.defaultModel ?? null;
    const choice = plan.settings?.creatorChoice ?? true;
    return plan.order
      .filter(({ model }) => model.key === defaultKey || model.scope === "offline" || (choice && model.scope === "creator"))
      .map(({ model, channel }) => ({ model, channel, isDefault: model.key === defaultKey, offline: model.scope === "offline" || !channel.enabled }));
  }

  /** 生成区可选的视频模型(ADR-078/083):能力表认识的;「生成视频」技能的默认模型标为缺省 */
  async listVideoModels(): Promise<{ items: VideoModelOption[] }> {
    const items: VideoModelOption[] = [];
    const control = await readControl(db);
    for (const { model, channel, isDefault, offline } of await this.creatorModels("video", "video.beat")) {
      const capabilities = videoCapabilitiesOf(channel.protocol, model.upstream);
      if (!capabilities) continue;
      const { imageInput: _imageInput, ...caps } = capabilities;
      items.push({
        key: model.key, label: model.name, note: model.note, isDefault, ...(offline ? { offline } : {}),
        capabilities: caps, price: { table: saleTable(model, channel, control), discountPermille: modelDiscount(model) },
      });
    }
    return { items };
  }

  /** 可选的出图模型:能力表认识的;技能的默认模型标为缺省。type = 给哪类设定条目的图选(ADR-098),不给 = AI 图片节点 */
  async listImageModels(userId?: string, type?: ImageModelsQuery["type"]): Promise<{ items: ImageModelOption[] }> {
    const skill = type ? IMAGESET_SKILL_OF_TYPE[type] : "shot.beat.frame";
    const items: ImageModelOption[] = [];
    // 「我的 Codex（本机）」排最前(ADR-092 第三期),规则和写提示词的一样;defaultOn 时节点选「默认」也走它
    const local = userId ? await this.codexLink.imageOption(userId, skill) : null;
    if (local) {
      items.push({
        key: LOCAL_IMAGE_MODEL, label: "我的 Codex（本机）", note: null, isDefault: false, perImageListMpt: 0, perImageMpt: 0, subjectRefs: LOCAL_IMAGE_REFS,
        ...(local.problem ? { offline: true } : {}), local: { device: local.device, online: local.online, problem: local.problem, defaultOn: local.defaultOn },
      });
    }
    const control = await readControl(db);
    for (const { model, channel, isDefault, offline } of await this.creatorModels("image", skill)) {
      const caps = imageCapabilitiesOf(channel.protocol, model.upstream);
      if (!caps) continue;
      items.push({
        key: model.key, label: model.name, note: model.note, isDefault, ...(offline ? { offline } : {}),
        ...perImage(estimatePoints(saleTable(model, channel, control), modelDiscount(model), { images: 1 })), subjectRefs: caps.subjectRefs,
      });
    }
    return { items };
  }

  /**
   * 写提示词可选的文本模型(分镜改版第 2B 期):渠道协议能跑文本的,按「写视频提示词」技能的模型顺序(写画面提示词共用这个选择器)。
   * 估价按写一次提示词的常见用量(输入约 2500、输出约 1500 token)乘售价,没有实测。默认模型标为缺省。
   */
  async listTextModels(userId?: string): Promise<{ items: TextModelOption[] }> {
    const items: TextModelOption[] = [];
    // 「我的 Codex（本机）」排最前(ADR-092):只有能用时才出现在选项里,用不了的标已停用(作品还选着它时显示)
    const local = userId ? await this.codexLink.textOption(userId, "shot.beat.videoprompt") : null;
    if (local) {
      items.push({
        key: LOCAL_TEXT_MODEL, label: "我的 Codex（本机）", note: null, isDefault: false, estimateListMpt: 0, estimateMpt: 0,
        ...(local.problem ? { offline: true } : {}), local: { device: local.device, online: local.online, problem: local.problem },
      });
    }
    const control = await readControl(db);
    for (const { model, channel, isDefault, offline } of await this.creatorModels("chat", "shot.beat.videoprompt")) {
      if (!supportsChat(channel.protocol)) continue;
      const est = estimatePoints(saleTable(model, channel, control), modelDiscount(model),
        { inputTokens: PROMPT_WRITE_INPUT_TOKENS, outputTokens: PROMPT_WRITE_OUTPUT_TOKENS });
      items.push({
        key: model.key, label: model.name, note: model.note, isDefault, ...(offline ? { offline } : {}),
        estimateListMpt: est?.listMpt ?? null, estimateMpt: est?.mpt ?? null,
      });
    }
    return { items };
  }

  // ---------- 后台技能页(ADR-083) ----------

  /**
   * 技能列表:代码清单 + 后台配置(模型顺序、默认、自选、参数、提示词生效视图)
   * + 所在的额度池(含两张挑池顺序里的位置、哪些套餐发)和最近 7 天的调用与点数(ADR-085)。
   */
  async listSkills(): Promise<{ items: AiSkillInfo[] }> {
    const [types, planPools, manual, assistant, recent] = await Promise.all([
      db.select().from(cAiPoolTypes).where(isNull(cAiPoolTypes.archivedAt)).orderBy(asc(cAiPoolTypes.sort), asc(cAiPoolTypes.createdAt)),
      db.select({ poolTypeId: cAiPlanPools.poolTypeId, plan: cAiPlans.name, pointsMpt: cAiPlanPools.pointsMpt, period: cAiPlanPools.period })
        .from(cAiPlanPools).innerJoin(cAiPlans, eq(cAiPlans.id, cAiPlanPools.planId)).where(isNull(cAiPlans.archivedAt))
        .orderBy(asc(cAiPlans.sort), asc(cAiPlans.createdAt)),
      pickOrder(db, "manual"),
      pickOrder(db, "assistant"),
      db.execute<{ skill: string; calls: number; failed: number; settled: number; charged: string; cost: string }>(sql`
        select skill, count(*)::int as calls, (count(*) filter (where status in ('released', 'undelivered')))::int as failed,
          (count(*) filter (where status = 'settled' and charged_mpt is not null))::int as settled,
          coalesce(sum(charged_mpt) filter (where status = 'settled'), 0)::text as charged,
          coalesce(sum(cost_milli) filter (where status in ('settled', 'undelivered')), 0)::text as cost
        from c_ai_ledger where accepted_at >= now() - interval '7 days' group by skill`),
    ]);
    const unit = { daily: "日", weekly: "周", monthly: "月" } as const;
    const grantOf = (t: typeof types[number]) => {
      if (t.kind === "compensation") return "退还与平台补偿";
      const plans = planPools.filter((p) => p.poolTypeId === t.id);
      return plans.length ? plans.map((p) => `${p.plan} ${formatPoints(p.pointsMpt)}/${unit[p.period]}`).join("、") : "独立发放（赠送等）";
    };
    const rankIn = (order: string[], t: typeof types[number]) => t.kind === "compensation" ? order.length : order.indexOf(t.id) >= 0 ? order.indexOf(t.id) : null;
    const recentOf = new Map([...recent].map((r) => [r.skill, r]));
    const [settings, rows] = await Promise.all([
      db.select().from(cAiSkillSettings),
      db
        .select({ skill: cAiSkillModels.skill, model: cAiModels, channel: cAiChannels })
        .from(cAiSkillModels)
        .innerJoin(cAiModels, eq(cAiModels.key, cAiSkillModels.modelKey))
        .innerJoin(cAiChannels, eq(cAiChannels.id, cAiModels.channelId))
        .orderBy(asc(cAiSkillModels.skill), asc(cAiSkillModels.position)),
    ]);
    const byKey = new Map(settings.map((r) => [r.skill, r]));
    return {
      items: SKILL_CATALOG.map((entry) => {
        const o = byKey.get(entry.key) ?? null;
        const def = SKILLS[entry.key];
        return {
          key: entry.key,
          label: entry.label,
          category: entry.category,
          modality: entry.modality,
          summary: entry.summary,
          creatorPick: entry.creatorPick ?? false,
          pickWith: entry.pickWith ?? null,
          pending: entry.pending ?? null,
          models: rows.filter((r) => r.skill === entry.key).map(({ model, channel }) => ({
            key: model.key,
            name: model.name,
            channelName: channel.name,
            scope: model.scope,
            usable: !modelUnavailable(model, channel),
            offline: model.scope === "offline" || !channel.enabled,
          })),
          defaultModel: o?.defaultModel ?? null,
          creatorChoice: o?.creatorChoice ?? true,
          allowCreatorLocal: localCapable(entry.modality) ? o?.allowCreatorLocal ?? true : null,
          params: entry.modality === "chat" && def ? {
            maxTokens: o?.maxTokens ?? null,
            temperature: o?.temperature != null ? o.temperature / 100 : null,
            defaultMaxTokens: def.maxTokens,
            defaultTemperature: def.temperature,
          } : null,
          prompt: entry.prompt && def ? promptView(def, o) : null,
          pools: types.filter((t) => t.kind === "compensation" || t.skills.includes(entry.key)).map((t) => ({
            id: t.id, name: t.name, kind: t.kind, manualRank: rankIn(manual, t), assistantRank: rankIn(assistant, t), grant: grantOf(t),
          })),
          recent: ((r) => ({ calls: r?.calls ?? 0, failed: r?.failed ?? 0, avgMpt: r?.settled ? Math.round(Number(r.charged) / r.settled) : null,
            totalMpt: Number(r?.charged ?? 0), costMilli: Number(r?.cost ?? 0) }))(recentOf.get(entry.key)),
        };
      }),
    };
  }

  /**
   * 改技能(ADR-083):没给的字段不动。模型顺序整串替换,要同时给默认模型(必须在顺序里、没下线);
   * 模型要是这个技能的模态、能力表认识。参数和提示词值等于代码默认的存 null(只记真实差异)。
   */
  async updateSkill(skill: string, input: AiSkillUpdateInput): Promise<{ ok: true }> {
    const entry = skillOf(skill);
    if (!entry) throw new NotFoundException(`未知技能「${skill}」`);
    const def = SKILLS[skill];
    const patch: Partial<typeof cAiSkillSettings.$inferInsert> = {};

    let models: string[] | undefined;
    if (input.models !== undefined) {
      models = input.models;
      if (new Set(models).size !== models.length) throw new BadRequestException("模型顺序里有重复的模型");
      if (input.defaultModel === undefined) throw new BadRequestException("改模型顺序时要一起给默认模型");
      if (models.length === 0 && input.defaultModel !== null) throw new BadRequestException("模型顺序是空的,不能设默认模型");
      if (models.length > 0 && (input.defaultModel === null || !models.includes(input.defaultModel))) throw new BadRequestException("默认模型要在模型顺序里");
      const rows = models.length
        ? await db.select({ model: cAiModels, channel: cAiChannels }).from(cAiModels)
          .innerJoin(cAiChannels, eq(cAiChannels.id, cAiModels.channelId)).where(inArray(cAiModels.key, models))
        : [];
      for (const key of models) {
        const row = rows.find((r) => r.model.key === key);
        if (!row) throw new BadRequestException(`模型「${key}」不存在`);
        if (row.model.modality !== entry.modality) throw new BadRequestException(`模型「${row.model.name}」不是这个技能要的模态`);
        if (!modelKnown(row.channel.protocol, row.model.modality, row.model.upstream)) {
          throw new BadRequestException(`模型「${row.model.name}」的渠道协议或上游模型名能力表不认识,不能用于技能`);
        }
      }
      patch.defaultModel = input.defaultModel;
    } else if (input.defaultModel !== undefined) {
      const listed = await db.select({ key: cAiSkillModels.modelKey }).from(cAiSkillModels).where(eq(cAiSkillModels.skill, skill));
      if (input.defaultModel === null ? listed.length > 0 : !listed.some((r) => r.key === input.defaultModel)) {
        throw new BadRequestException("默认模型要在模型顺序里");
      }
      patch.defaultModel = input.defaultModel;
    }
    if (patch.defaultModel) {
      const [row] = await db.select({ model: cAiModels, channel: cAiChannels }).from(cAiModels)
        .innerJoin(cAiChannels, eq(cAiChannels.id, cAiModels.channelId)).where(eq(cAiModels.key, patch.defaultModel));
      if (row && (row.model.scope === "offline" || !row.channel.enabled)) throw new BadRequestException(`模型「${row.model.name}」已下线,不能做默认模型`);
    }

    if (input.creatorChoice !== undefined) patch.creatorChoice = input.creatorChoice;
    if (input.allowCreatorLocal !== undefined) {
      if (!localCapable(entry.modality)) throw new BadRequestException("这个技能不能使用创作者的 Codex");
      patch.allowCreatorLocal = input.allowCreatorLocal;
    }

    if (input.maxTokens !== undefined || input.temperature !== undefined) {
      if (entry.modality !== "chat" || !def) throw new BadRequestException("这个技能没有输出长度和温度参数");
      if (input.maxTokens !== undefined) patch.maxTokens = input.maxTokens == null || input.maxTokens === def.maxTokens ? null : input.maxTokens;
      if (input.temperature !== undefined) {
        patch.temperature = input.temperature == null || input.temperature === def.temperature ? null : Math.round(input.temperature * 100);
      }
    }

    if (input.prompt !== undefined) {
      if (!entry.prompt || !def) throw new BadRequestException("这个技能没有可改的提示词");
      Object.assign(patch, normalizedPrompt(def, input.prompt));
    }

    await db.transaction(async (tx) => {
      await tx.insert(cAiSkillSettings).values({ skill, ...patch }).onConflictDoUpdate({ target: cAiSkillSettings.skill, set: { ...patch, updatedAt: new Date() } });
      if (models) {
        await tx.delete(cAiSkillModels).where(eq(cAiSkillModels.skill, skill));
        if (models.length) await tx.insert(cAiSkillModels).values(models.map((modelKey, position) => ({ skill, modelKey, position })));
      }
    });
    return { ok: true };
  }

  /** 技能的后台配置(执行时取提示词覆盖和参数;没配过返回 null) */
  async skillSettings(skill: string): Promise<CAiSkillSettingsRow | null> {
    return (await db.select().from(cAiSkillSettings).where(eq(cAiSkillSettings.skill, skill)).limit(1))[0] ?? null;
  }

  /**
   * 单次(非流式)skill 执行:整体结果返回,不建 SSE(给视频 prompt 生成等需要完整产物/JSON 的调用方)。
   * text skill → data=正文(chat 已滤推理段);json skill → 传 schema,经 generateStructured 校验解析。
   * 跟着技能默认走的调用,渠道确定没收下请求时换下一个模型(ADR-083);modelKey 点名的不换。
   */
  async runSkillOnce<T = string>(
    skill: string,
    input: Record<string, unknown>,
    opts: { userId?: string; projectId?: string; schema?: ZodType<T>; signal?: AbortSignal; modelKey?: string; origin?: CallOwner["origin"]; originRef?: string; platform?: boolean } = {},
  ): Promise<{ data: T; usage?: TokenUsage; imagesUsed: boolean }> {
    opts.signal?.throwIfAborted();
    if (!SKILLS[skill]) throw new NotFoundException(`未知 skill "${skill}"`);
    const [candidates, settings] = await Promise.all([
      this.chatCandidates(skill, { ...(opts.modelKey ? { modelKey: opts.modelKey } : {}), userId: opts.userId, projectId: opts.projectId, origin: opts.origin,
        originRef: opts.originRef, platform: opts.platform }),
      this.skillSettings(skill),
    ]);
    return this.withCandidates(skill, candidates, opts.signal, async (c) => {
      const { req, imagesUsed } = this.chatRequest(skill, c, settings, { ...input, projectId: opts.projectId }, opts.signal);
      const provider = this.quota.meteredProvider(c, { userId: opts.userId, projectId: opts.projectId, skill, ...(opts.origin ? { origin: opts.origin, originRef: opts.originRef } : {}) });
      if (opts.schema) return { ...(await generateStructured(provider, req, opts.schema)), imagesUsed };
      const out = await provider.chat(req);
      return { data: out.content as T, usage: out.usage, imagesUsed };
    });
  }
}

/** 提示词生效视图:代码默认与覆盖逐字段合并;overridden 只数和代码默认有真实差异的字段 */
/** 按售价估一次的点数:标价和乘了模型折扣的;价目算不了(缺单位)返回 null */
function estimatePoints(table: PriceTable, discountPermille: number, usage: Parameters<typeof priceAmount>[1]): { listMpt: number; mpt: number } | null {
  try {
    const listMpt = priceAmount(table, usage);
    return { listMpt, mpt: discounted(listMpt, discountPermille) };
  } catch {
    return null;
  }
}
const perImage = (p: { listMpt: number; mpt: number } | null) => ({ perImageListMpt: p?.listMpt ?? 0, perImageMpt: p?.mpt ?? 0 });

function promptView(def: SkillDef, o: PromptOverride | null): NonNullable<AiSkillInfo["prompt"]> {
  const fieldDescs = o?.jsonFieldDescs ?? {};
  const differs = (v: string | null | undefined, dflt: string) => v != null && v !== dflt;
  return {
    vars: [...def.vars],
    systemBackground: o?.systemBackground ?? def.systemBackground,
    systemOutput: o?.systemOutput ?? def.systemOutput,
    jsonFields: (def.jsonFields ?? []).map((f) => ({ name: f.name, desc: fieldDescs[f.name] ?? f.desc })),
    systemForbidden: o?.systemForbidden ?? def.systemForbidden,
    examplePos: o?.examplePos ?? def.examplePos ?? "",
    exampleNeg: o?.exampleNeg ?? def.exampleNeg ?? "",
    systemless: !def.systemBackground && !def.systemOutput && !def.systemForbidden && !(def.jsonFields?.length),
    userTemplate: o?.userTemplate ?? def.userTemplate,
    format: (o?.format ?? def.format) as "text" | "json",
    overridden: {
      systemBackground: differs(o?.systemBackground, def.systemBackground),
      systemOutput: differs(o?.systemOutput, def.systemOutput),
      jsonFieldDescs: def.jsonFields?.some((f) => differs(fieldDescs[f.name], f.desc)) ?? false,
      systemForbidden: differs(o?.systemForbidden, def.systemForbidden),
      examplePos: differs(o?.examplePos, def.examplePos ?? ""),
      exampleNeg: differs(o?.exampleNeg, def.exampleNeg ?? ""),
      userTemplate: differs(o?.userTemplate, def.userTemplate),
      format: differs(o?.format, def.format),
    },
  };
}

/** 提交的提示词字段 → 覆盖列:没给的不动,null 或等于代码默认的存 null;json 字段描述只留代码声明过、和默认不同的 */
function normalizedPrompt(def: SkillDef, p: NonNullable<AiSkillUpdateInput["prompt"]>): Partial<PromptOverride> {
  const out: Partial<PromptOverride> = {};
  const norm = (v: string | null | undefined, dflt: string) => (v == null || v === dflt ? null : v);
  if (p.systemBackground !== undefined) out.systemBackground = norm(p.systemBackground, def.systemBackground);
  if (p.systemOutput !== undefined) out.systemOutput = norm(p.systemOutput, def.systemOutput);
  if (p.systemForbidden !== undefined) out.systemForbidden = norm(p.systemForbidden, def.systemForbidden);
  // 正反例:空串保留 = 显式清掉代码默认(默认带反例的技能可以清掉)
  if (p.examplePos !== undefined) out.examplePos = norm(p.examplePos, def.examplePos ?? "");
  if (p.exampleNeg !== undefined) out.exampleNeg = norm(p.exampleNeg, def.exampleNeg ?? "");
  if (p.userTemplate !== undefined) out.userTemplate = norm(p.userTemplate, def.userTemplate);
  if (p.format !== undefined) out.format = norm(p.format, def.format);
  if (p.jsonFieldDescs !== undefined) {
    const defaults = new Map((def.jsonFields ?? []).map((f) => [f.name, f.desc]));
    const kept = Object.entries(p.jsonFieldDescs ?? {}).filter(([name, desc]) => defaults.has(name) && desc !== defaults.get(name));
    out.jsonFieldDescs = kept.length ? Object.fromEntries(kept) : null;
  }
  return out;
}

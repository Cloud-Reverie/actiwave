/**
 * LLM 模块(ADR-019):渠道/模型/路由的 admin CRUD + 创作端 skill 执行。
 * 密钥 AES-256-GCM 加密落库(APP_SECRET),只写不读(接口永不回传明文)。
 * skill registry(默认模板/变量逻辑)在 ./skills.ts 进 git;admin /admin/llm/skills 可覆盖文案与输出格式(ADR-020)。
 */
import { BadRequestException, ConflictException, Injectable, NotFoundException } from "@nestjs/common";
import {
  createChatProvider,
  decryptSecret,
  degradeChatRequest,
  encryptSecret,
  maskSecret,
  generateStructured,
  supportsChat,
  type ChatRequest,
  type LLMProvider,
  type TokenUsage,
} from "@actiwave/llm";
import type { ZodType } from "zod";
import { cLlmModels, cLlmProviders, cLlmRoutes, cLlmSkills, cLlmUsage, cProjects } from "@actiwave/db";
import { log } from "../../common/log";
import { db } from "../../infra/db/client";
import { and, desc, eq, inArray, sql } from "drizzle-orm";
import { AuthUser } from "../../common/decorators/current-user.decorator";
import { SKILLS, buildMessages, legacySystemOverride, LEGACY_FLAT_SYSTEM_PROMPTS, LEGACY_FLAT_USER_TEMPLATES } from "./skills";
import { QuotaService, type MeteredRoute } from "./quota.service";
import { imageCapabilitiesOf, videoCapabilitiesOf, videoModelLabel } from "@actiwave/generation";
import type { ImageModelOption, TextModelOption, VideoModelOption } from "@actiwave/api";

/** 写一次提示词的常见用量(估价用,没有实测):输入约 2500 token,输出约 1500 token */
const PROMPT_WRITE_INPUT_TOKENS = 2500;
const PROMPT_WRITE_OUTPUT_TOKENS = 1500;

/** 文本模型输入、输出单价都配了(预算按两者预估,缺一个就受理不了) */
function chatPriced(model: { pricePromptMilli: number | null; priceCompletionMilli: number | null }): boolean {
  return model.pricePromptMilli != null && model.priceCompletionMilli != null;
}
// ---------- 密钥加密(实现下沉 @actiwave/llm,server/agent 共用;只写不读,接口永不回传明文) ----------

function appSecret(): string {
  const s = process.env.APP_SECRET ?? "";
  if (!s) throw new Error("APP_SECRET 未配置,无法加解密 LLM 渠道密钥");
  return s;
}

export function encryptApiKey(plain: string): string {
  return encryptSecret(plain, appSecret());
}

export function decryptApiKey(enc: string): string {
  return decryptSecret(enc, appSecret());
}

export function maskApiKey(enc: string): string {
  return maskSecret(enc);
}

// ---------- Service ----------

export interface LlmModelRow {
  id: string;
  providerId: string;
  model: string;
  modality: "chat" | "image" | "audio" | "video" | "embedding";
  enabled: boolean;
  providerName: string;
  providerType: string;
  baseUrl: string;
  apiKeyEnc: string;
  pricePromptMilli: number | null;
  priceCompletionMilli: number | null;
  pricePerImageMilli: number | null;
}

@Injectable()
export class LlmService {
  constructor(private readonly quota: QuotaService) {}
  /**
   * 启动迁移/seed(幂等):
   * 1) ADR-032 拆分迁移:c_llm_skills 里 system_prompt=拆分前默认(物化未改)的行清 NULL,
   *    回落新三段代码默认;真改过的保留,由 buildMessages 的 legacy 兜底生效,admin 下次保存即迁移。
   *    (旧的「物化 seed」已删:listSkills 是代码+覆盖合并视图,admin 打开即见可改,不再落库物化。)
   * 2) 为 imageset 新 skill 复制 image.entity 的模型路由(agent 按精确 skill 匹配路由,缺路由=任务必失败)。
   */
  async onModuleInit(): Promise<void> {
    await db
      .update(cLlmSkills)
      .set({ systemPrompt: null })
      .where(inArray(cLlmSkills.systemPrompt, LEGACY_FLAT_SYSTEM_PROMPTS));
    // user_template 旧物化清理:值=当前或历史代码默认的行清 NULL(代码是默认单源;admin 真改过的保留)。
    // 不做的话,每次改模板默认都会被库里物化的旧默认盖住(等值时无害,默认一变即成隐藏覆盖)。
    const knownTemplates = [
      ...new Set([...Object.values(SKILLS).map((s) => s.userTemplate), ...LEGACY_FLAT_USER_TEMPLATES]),
    ];
    await db.update(cLlmSkills).set({ userTemplate: null }).where(inArray(cLlmSkills.userTemplate, knownTemplates));
    await db.execute(sql`
      INSERT INTO c_llm_routes (skill, model_id)
      SELECT s.skill, r.model_id
      FROM c_llm_routes r
      CROSS JOIN (VALUES
        ('codex.entity.character.imageset.generate'),
        ('codex.entity.scene.imageset.generate'),
        ('codex.entity.item.imageset.generate')
      ) AS s(skill)
      WHERE r.skill = 'image.entity'
      ON CONFLICT (skill) DO NOTHING
    `);
    // 剧情线画卷背景(ADR-063 C9):复制首帧的图片路由(生产只有 shot.beat.frame 配了图片模型,image.entity 没有)
    await db.execute(sql`
      INSERT INTO c_llm_routes (skill, model_id)
      SELECT 'storyline.backdrop', r.model_id
      FROM c_llm_routes r
      WHERE r.skill = 'shot.beat.frame'
      ON CONFLICT (skill) DO NOTHING
    `);
    // profile.expand 按类型拆分(2026-09-09):旧单键路由复制到三个新键后删除;
    // skill 模板不物化进 c_llm_skills(代码默认即源,admin 编辑时才 upsert 落库,演进改代码即生效)
    await db.execute(sql`
      INSERT INTO c_llm_routes (skill, model_id, max_tokens, temperature)
      SELECT s.skill, r.model_id, r.max_tokens, r.temperature
      FROM c_llm_routes r
      CROSS JOIN (VALUES
        ('codex.entity.character.profile.expand'),
        ('codex.entity.scene.profile.expand'),
        ('codex.entity.item.profile.expand')
      ) AS s(skill)
      WHERE r.skill = 'codex.profile.expand'
      ON CONFLICT (skill) DO NOTHING
    `);
    await db.execute(sql`DELETE FROM c_llm_routes WHERE skill = 'codex.profile.expand'`);
    // shot.beat.videoprompt(ADR-026):复制 chat 主路由(character.profile.expand 是 chat skill 的代表;
    // 须排在上一段之后——新键路由刚从旧键复制而来)
    await db.execute(sql`
      INSERT INTO c_llm_routes (skill, model_id, max_tokens, temperature)
      SELECT 'shot.beat.videoprompt', r.model_id, r.max_tokens, r.temperature
      FROM c_llm_routes r
      WHERE r.skill = 'codex.entity.character.profile.expand'
      ON CONFLICT (skill) DO NOTHING
    `);
    // 画面提示词从 shot.beat.videoprompt 拆出(分镜改版第 2B 期):复制它的路由(须排在上一段之后)
    await db.execute(sql`
      INSERT INTO c_llm_routes (skill, model_id, max_tokens, temperature)
      SELECT 'shot.beat.imageprompt', r.model_id, r.max_tokens, r.temperature
      FROM c_llm_routes r
      WHERE r.skill = 'shot.beat.videoprompt'
      ON CONFLICT (skill) DO NOTHING
    `);
    // 新建向导 skill(ADR-038):复制 chat 主路由的模型指向,但**不带 max_tokens/temperature**——
    // 参数三级优先(路由>代码默认)下,继承 profile.expand 的 4000 会把向导大 JSON 的生成在
    // 思考段掐死(finish=length,实测教训);向导各 skill 的 token 预算差异大,以代码默认为单源。
    await db.execute(sql`
      INSERT INTO c_llm_routes (skill, model_id)
      SELECT s.skill, r.model_id
      FROM c_llm_routes r
      CROSS JOIN (VALUES
        ('wizard.polish'),
        ('wizard.design'),
        ('wizard.story.shots'),
        ('wizard.story.endings')
      ) AS s(skill)
      WHERE r.skill = 'codex.entity.character.profile.expand'
      ON CONFLICT (skill) DO NOTHING
    `);
    // 作品主题(ADR-053 T7):同样复制 chat 主路由的模型指向、不带参数;admin 可改指 anthropic 渠道以启用看图
    await db.execute(sql`
      INSERT INTO c_llm_routes (skill, model_id)
      SELECT 'work.theme', r.model_id
      FROM c_llm_routes r
      WHERE r.skill = 'codex.entity.character.profile.expand'
      ON CONFLICT (skill) DO NOTHING
    `);
    // 图鉴与结局文字起草(ADR-063 C4):同样复制 chat 主路由的模型指向、不带参数(以代码默认为单源)
    await db.execute(sql`
      INSERT INTO c_llm_routes (skill, model_id)
      SELECT s.skill, r.model_id
      FROM c_llm_routes r
      CROSS JOIN (VALUES
        ('codex.bio'),
        ('work.codexLabels'),
        ('ending.hint'),
        ('ending.echoes')
      ) AS s(skill)
      WHERE r.skill = 'codex.entity.character.profile.expand'
      ON CONFLICT (skill) DO NOTHING
    `);
    // 章节结算起草(ADR-064 E3):复制回响起草的模型指向(admin 给回响换了模型,结算跟着用同一个),不带参数
    await db.execute(sql`
      INSERT INTO c_llm_routes (skill, model_id)
      SELECT 'chapter.recap', r.model_id
      FROM c_llm_routes r
      WHERE r.skill = 'ending.echoes'
      ON CONFLICT (skill) DO NOTHING
    `);
    // 作品内容翻译(ADR-074 第 2 期):复制 chat 主路由的模型指向、不带参数;admin 可改指更擅长翻译的模型
    await db.execute(sql`
      INSERT INTO c_llm_routes (skill, model_id)
      SELECT 'work.translate', r.model_id
      FROM c_llm_routes r
      WHERE r.skill = 'codex.entity.character.profile.expand'
      ON CONFLICT (skill) DO NOTHING
    `);
    // 清理:首版复制误带 max_tokens=4000 的行回落代码默认;wizard.story 已拆两键,旧路由行删除
    await db.execute(sql`DELETE FROM c_llm_routes WHERE skill = 'wizard.story'`);
    await db.execute(
      sql`UPDATE c_llm_routes SET max_tokens = NULL, temperature = NULL WHERE skill LIKE 'wizard.%'`,
    );
    // 3) 配额默认行(ADR-041):platform/daily 全平台兜底 + tier/free/daily 即「每人限额」
    //    (无 creator 角色者命中 free 档;creator 档将来插行即差异化)。env 可调,已存在行不覆盖。
    const platformDaily = Number(process.env.LLM_PLATFORM_DAILY_MILLI ?? 50_000); // 50 元/日
    const userDaily = Number(process.env.LLM_USER_DAILY_MILLI ?? 5_000); // 5 元/日/人
    await db.execute(sql`
      INSERT INTO c_llm_budgets (id, scope, scope_key, period, limit_milli, enabled)
      VALUES
        (gen_random_uuid(), 'platform', '', 'daily', ${platformDaily}, true),
        (gen_random_uuid(), 'tier', 'free', 'daily', ${userDaily}, true)
      ON CONFLICT (scope, scope_key, period) DO NOTHING
    `);
  }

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

  /** 解析某 skill 的路由 → 实例化 provider(进程内缓存 provider 实例,配置改动即失效重建) */
  async resolve(skill: string, opts: { modelId?: string } = {}): Promise<MeteredRoute & { model: string; maxTokens?: number; temperature?: number }> {
    const row = opts.modelId ? await this.chosenTextModel(skill, opts.modelId) : (await db
      .select({ route: cLlmRoutes, model: cLlmModels, provider: cLlmProviders })
      .from(cLlmRoutes)
      .innerJoin(cLlmModels, eq(cLlmRoutes.modelId, cLlmModels.id))
      .innerJoin(cLlmProviders, eq(cLlmModels.providerId, cLlmProviders.id))
      .where(and(eq(cLlmRoutes.skill, skill), eq(cLlmProviders.enabled, true), eq(cLlmModels.enabled, true)))
      .limit(1))[0];
    if (!row) {
      throw new NotFoundException(`skill "${skill}" 未配置模型路由(admin /admin/llm)`);
    }
    return {
      provider: this.instantiate(row.provider.type, row.provider.baseUrl, row.provider.apiKeyEnc),
      providerId: row.provider.id, modelId: row.model.id,
      context: { providerType: row.provider.type, baseUrl: row.provider.baseUrl, model: row.model.model,
        pricePerImageMilli: row.model.pricePerImageMilli, pricePerCallMilli: row.model.pricePerCallMilli,
        pricePromptMilli: row.model.pricePromptMilli, priceCompletionMilli: row.model.priceCompletionMilli,
        priceVersion: `${row.model.id}:${row.model.pricePromptMilli}:${row.model.priceCompletionMilli}` },
      model: row.model.model,
      maxTokens: row.route?.maxTokens ?? undefined,
      temperature: row.route?.temperature != null ? row.route.temperature / 100 : undefined,
    };
  }

  /**
   * 创作者为写提示词选的文本模型(分镜改版第 2B 期):要启用、开了「创作者可选」;参数沿用这个 skill 路由上的。
   * 调用方已经核对过它在可选列表里,这里再查一次是防止核对之后被停用。
   */
  private async chosenTextModel(skill: string, modelId: string) {
    const [hit] = await db
      .select({ model: cLlmModels, provider: cLlmProviders })
      .from(cLlmModels)
      .innerJoin(cLlmProviders, eq(cLlmModels.providerId, cLlmProviders.id))
      .where(and(eq(cLlmModels.id, modelId), eq(cLlmModels.modality, "chat"), eq(cLlmModels.creatorSelectable, true), eq(cLlmModels.enabled, true), eq(cLlmProviders.enabled, true)))
      .limit(1);
    if (!hit) throw new BadRequestException("这个模型现在不能用来写提示词(没启用或后台没开放给创作者)");
    const [route] = await db.select().from(cLlmRoutes).where(eq(cLlmRoutes.skill, skill)).limit(1);
    return { ...hit, route: route ?? null };
  }

  /** 工厂装配(ADR-031:switch 下沉 @actiwave/llm;未知类型维持 400 语义) */
  private instantiate(type: string, baseUrl: string, apiKeyEnc: string): LLMProvider {
    const apiKey = decryptApiKey(apiKeyEnc);
    try {
      return createChatProvider(type, { apiKey, baseUrl });
    } catch (err) {
      throw new BadRequestException(err instanceof Error ? err.message : `未知的 LLM 渠道类型 "${type}"`);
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

  /** admin:渠道列表(key 掩码)/ 新建 / 删除 */
  async listProviders() {
    const rows = await db.select().from(cLlmProviders).orderBy(cLlmProviders.createdAt);
    return {
      items: rows.map((r) => ({
        id: r.id,
        name: r.name,
        type: r.type,
        baseUrl: r.baseUrl,
        enabled: r.enabled,
        apiKeyMasked: maskApiKey(r.apiKeyEnc),
        createdAt: r.createdAt.toISOString(),
      })),
    };
  }

  async createProvider(input: { name: string; type: string; baseUrl: string; apiKey: string }) {
    const apiKeyEnc = encryptApiKey(input.apiKey);
    const [row] = await db
      .insert(cLlmProviders)
      .values({ name: input.name, type: input.type, baseUrl: input.baseUrl, apiKeyEnc })
      .returning();
    return { id: row!.id };
  }

  async deleteProvider(id: string) {
    try {
      const ok = (await db.delete(cLlmProviders).where(eq(cLlmProviders.id, id)).returning()).length > 0;
      if (!ok) throw new NotFoundException("渠道不存在");
      return { ok: true };
    } catch (error) {
      const code = (error as { code?: string; cause?: { code?: string } });
      if (code.code === '23503' || code.cause?.code === '23503') throw new ConflictException("渠道已被生成执行记录引用,可禁用新提交但不能删除");
      throw error;
    }
  }

  async toggleProvider(id: string, enabled: boolean) {
    const [row] = await db.update(cLlmProviders).set({ enabled, updatedAt: new Date() }).where(eq(cLlmProviders.id, id)).returning();
    if (!row) throw new NotFoundException("渠道不存在");
    return { ok: true };
  }

  /** admin:模型注册 / 路由配置 */
  async registerModel(input: { providerId: string; model: string; modality: LlmModelRow["modality"] }) {
    const [row] = await db.insert(cLlmModels).values(input).returning();
    return { id: row!.id };
  }

  async setPricing(id: string, input: Partial<Pick<typeof cLlmModels.$inferInsert, 'pricePromptMilli' | 'priceCompletionMilli' | 'pricePerImageMilli' | 'pricePerCallMilli' | 'priceVideo6Milli' | 'priceVideo10Milli' | 'videoPricing'>>) {
    const rows = await db.update(cLlmModels).set(input).where(eq(cLlmModels.id, id)).returning();
    if (!rows.length) throw new NotFoundException('模型不存在');
    return { ok: true };
  }

  /**
   * 生成区可选的视频模型(ADR-078):启用中的视频模型与渠道,能力表认识(认不出的不给选,免得用错协议),
   * 且配了价格(未配价格的模型受理时会被拒,列出来只会让创作者白点)。video.beat 路由指向的标为缺省。
   */
  async listVideoModels(): Promise<{ items: VideoModelOption[] }> {
    const rows = await db
      .select({ model: cLlmModels, provider: cLlmProviders })
      .from(cLlmModels)
      .innerJoin(cLlmProviders, eq(cLlmModels.providerId, cLlmProviders.id))
      .where(and(eq(cLlmModels.modality, "video"), eq(cLlmModels.enabled, true), eq(cLlmProviders.enabled, true)))
      .orderBy(cLlmModels.createdAt);
    const [route] = await db.select({ modelId: cLlmRoutes.modelId }).from(cLlmRoutes).where(eq(cLlmRoutes.skill, "video.beat"));
    const items: VideoModelOption[] = [];
    for (const { model, provider } of rows) {
      const capabilities = videoCapabilitiesOf(provider.type, model.model);
      if (!capabilities) continue;
      const priced = model.videoPricing != null || model.pricePerCallMilli != null || model.priceVideo6Milli != null || model.priceVideo10Milli != null;
      if (!priced) continue;
      const { imageInput: _imageInput, ...caps } = capabilities;
      items.push({
        id: model.id, model: model.model, label: videoModelLabel(model.model),
        providerName: provider.name, providerType: provider.type, isDefault: route?.modelId === model.id,
        capabilities: caps,
        pricing: { video: model.videoPricing ?? null, perCallMilli: model.pricePerCallMilli, video6Milli: model.priceVideo6Milli, video10Milli: model.priceVideo10Milli },
      });
    }
    // 缺省模型排第一
    items.sort((a, b) => Number(b.isDefault) - Number(a.isDefault));
    return { items };
  }

  /**
   * AI 图片节点可选的出图模型:启用中的图片模型与渠道,渠道类型能出图(认不出的不给选,免得用错协议),
   * 且配了每张单价(没配价格的受理时会被拒)。shot.beat.frame 路由指向的标为缺省,排第一。
   */
  async listImageModels(): Promise<{ items: ImageModelOption[] }> {
    const rows = await db
      .select({ model: cLlmModels, provider: cLlmProviders })
      .from(cLlmModels)
      .innerJoin(cLlmProviders, eq(cLlmModels.providerId, cLlmProviders.id))
      .where(and(eq(cLlmModels.modality, "image"), eq(cLlmModels.enabled, true), eq(cLlmProviders.enabled, true)))
      .orderBy(cLlmModels.createdAt);
    const [route] = await db.select({ modelId: cLlmRoutes.modelId }).from(cLlmRoutes).where(eq(cLlmRoutes.skill, "shot.beat.frame"));
    const items: ImageModelOption[] = [];
    for (const { model, provider } of rows) {
      const caps = imageCapabilitiesOf(provider.type, model.model);
      if (!caps || model.pricePerImageMilli == null) continue;
      items.push({ id: model.id, model: model.model, providerName: provider.name, isDefault: route?.modelId === model.id,
        perImageMilli: model.pricePerImageMilli, subjectRefs: caps.subjectRefs });
    }
    items.sort((a, b) => Number(b.isDefault) - Number(a.isDefault));
    return { items };
  }

  /**
   * 写提示词可选的文本模型(分镜改版第 2B 期):启用中的文本模型与渠道,后台开了「创作者可选」,且输入、输出单价都配了
   * (没配价格的受理时会被预算拒掉,列出来也用不了)。
   * 估价按写一次提示词的常见用量(输入约 2500、输出约 1500 token)乘单价,没有实测。
   * 写提示词的 skill 路由指向的标为缺省,排第一。
   */
  async listTextModels(): Promise<{ items: TextModelOption[] }> {
    const rows = await db
      .select({ model: cLlmModels, providerType: cLlmProviders.type })
      .from(cLlmModels)
      .innerJoin(cLlmProviders, eq(cLlmModels.providerId, cLlmProviders.id))
      .where(and(eq(cLlmModels.modality, "chat"), eq(cLlmModels.creatorSelectable, true), eq(cLlmModels.enabled, true), eq(cLlmProviders.enabled, true)))
      .orderBy(cLlmModels.createdAt);
    const [route] = await db.select({ modelId: cLlmRoutes.modelId }).from(cLlmRoutes).where(eq(cLlmRoutes.skill, "shot.beat.videoprompt"));
    // 渠道类型跑不了文本的、没配价的不给选:选了写的时候才报错
    const items = rows.filter((r) => supportsChat(r.providerType) && chatPriced(r.model)).map(({ model }) => ({
      id: model.id,
      label: model.model,
      note: model.creatorNote,
      estimateMilli: Math.round((PROMPT_WRITE_INPUT_TOKENS * model.pricePromptMilli! + PROMPT_WRITE_OUTPUT_TOKENS * model.priceCompletionMilli!) / 1000),
      isDefault: route?.modelId === model.id,
    }));
    items.sort((a, b) => Number(b.isDefault) - Number(a.isDefault));
    return { items };
  }

  /** admin:文本模型给不给创作者写提示词时选 */
  async setModelCreator(id: string, input: { creatorSelectable: boolean; creatorNote: string | null }) {
    const [row] = await db
      .select({ model: cLlmModels, providerType: cLlmProviders.type })
      .from(cLlmModels)
      .innerJoin(cLlmProviders, eq(cLlmModels.providerId, cLlmProviders.id))
      .where(eq(cLlmModels.id, id));
    if (!row) throw new NotFoundException("模型不存在");
    if (row.model.modality !== "chat") throw new BadRequestException("只有文本模型能给创作者写提示词时选");
    if (input.creatorSelectable && !supportsChat(row.providerType)) {
      throw new BadRequestException(`「${row.providerType}」类型的渠道还不能跑文本模型,开了也写不了提示词`);
    }
    if (input.creatorSelectable && !chatPriced(row.model)) {
      throw new BadRequestException("先配好这个模型的输入、输出单价,再开放给创作者(没配价格写不了)");
    }
    await db.update(cLlmModels).set({ creatorSelectable: input.creatorSelectable, creatorNote: input.creatorNote || null }).where(eq(cLlmModels.id, id));
    return { ok: true };
  }

  async listModels() {
    const rows = await db
      .select({ model: cLlmModels, providerName: cLlmProviders.name, providerType: cLlmProviders.type })
      .from(cLlmModels)
      .innerJoin(cLlmProviders, eq(cLlmModels.providerId, cLlmProviders.id))
      .orderBy(cLlmModels.createdAt);
    // 视频模型带上能力表里的分辨率档,管理端按档配价(ADR-078);认不出的模型给空数组
    return { items: rows.map((r) => ({ ...r.model, providerName: r.providerName,
      videoResolutions: r.model.modality === "video" ? videoCapabilitiesOf(r.providerType, r.model.model)?.resolutions ?? [] : [] })) };
  }

  async setRoute(input: { skill: string; modelId: string; maxTokens?: number; temperature?: number }) {
    await db
      .insert(cLlmRoutes)
      .values({
        skill: input.skill,
        modelId: input.modelId,
        maxTokens: input.maxTokens,
        temperature: input.temperature !== undefined ? Math.round(input.temperature * 100) : undefined,
      })
      .onConflictDoUpdate({
        target: cLlmRoutes.skill,
        // excluded.* = 本次 insert 值:切换路由时未传的参数一并清空(旧值残留曾漏掉 temperature)
        set: {
          modelId: input.modelId,
          maxTokens: sql`excluded.max_tokens`,
          temperature: sql`excluded.temperature`,
          updatedAt: new Date(),
        },
      });
    return { ok: true };
  }

  async listRoutes() {
    return {
      items: await db
        .select({ skill: cLlmRoutes.skill, modelId: cLlmRoutes.modelId, model: cLlmModels.model })
        .from(cLlmRoutes)
        .innerJoin(cLlmModels, eq(cLlmRoutes.modelId, cLlmModels.id)),
    };
  }

  /** admin:用量流水(新→旧,最近 100 条) */
  async listUsage() {
    const rows = await db.select().from(cLlmUsage).orderBy(desc(cLlmUsage.createdAt), desc(cLlmUsage.id)).limit(100);
    return {
      items: rows.map((r) => ({ ...r, createdAt: r.createdAt.toISOString() })),
    };
  }

  /** admin:skill 配置视图 = 代码默认 + DB 覆盖字段级合并(overridden 标记哪些字段被 admin 改过);
   *  返回「生效视图」供编辑器直接回填;legacy 行(拆分前整段覆盖仍在生效)标记并整段并入背景展示 */
  async listSkills() {
    const overrides = await db.select().from(cLlmSkills);
    const byKey = new Map(overrides.map((r) => [r.skill, r]));
    return {
      items: Object.values(SKILLS).map((s) => {
        const o = byKey.get(s.key);
        const legacy = legacySystemOverride(o ?? null);
        const fieldDescs = o?.jsonFieldDescs ?? {};
        const jsonFieldOverridden = s.jsonFields?.some((f) => fieldDescs[f.name] != null && fieldDescs[f.name] !== f.desc) ?? false;
        return {
          key: s.key,
          summary: s.summary,
          vars: [...s.vars],
          systemBackground: legacy ? o!.systemPrompt! : (o?.systemBackground ?? s.systemBackground),
          systemOutput: legacy ? "" : (o?.systemOutput ?? s.systemOutput),
          jsonFields: legacy
            ? []
            : (s.jsonFields ?? []).map((f) => ({ name: f.name, desc: fieldDescs[f.name] ?? f.desc })),
          systemForbidden: legacy ? "" : (o?.systemForbidden ?? s.systemForbidden),
          examplePos: legacy ? "" : (o?.examplePos ?? s.examplePos ?? ""),
          exampleNeg: legacy ? "" : (o?.exampleNeg ?? s.exampleNeg ?? ""),
          legacySystem: legacy,
          systemless: !s.systemBackground && !s.systemOutput && !s.systemForbidden && !(s.jsonFields?.length),
          userTemplate: o?.userTemplate ?? s.userTemplate,
          format: (o?.format ?? s.format) as "text" | "json",
          // 生效参数 = skill 覆盖 ?? 代码默认(运行时再被路由夹在中间,优先级:skill > 路由 > 代码默认)
          maxTokens: o?.maxTokens ?? s.maxTokens,
          temperature: o?.temperature != null ? o.temperature / 100 : s.temperature,
          overridden: {
            // 只数「与代码默认有真实差异」(保存时值=默认已归一化为 null,非 null 即差异)
            systemBackground: !legacy && o?.systemBackground != null && o.systemBackground !== s.systemBackground,
            systemOutput: !legacy && o?.systemOutput != null && o.systemOutput !== s.systemOutput,
            jsonFieldDescs: jsonFieldOverridden,
            systemForbidden: !legacy && o?.systemForbidden != null && o.systemForbidden !== s.systemForbidden,
            examplePos: !legacy && o?.examplePos != null && o.examplePos !== (s.examplePos ?? ""),
            exampleNeg: !legacy && o?.exampleNeg != null && o.exampleNeg !== (s.exampleNeg ?? ""),
            userTemplate: o?.userTemplate != null && o.userTemplate !== s.userTemplate,
            format: o?.format != null && o.format !== s.format,
            maxTokens: o?.maxTokens != null,
            temperature: o?.temperature != null,
          },
        };
      }),
    };
  }

  /** admin:保存 skill 覆盖(skill 必须在代码 registry;前端全量提交,值=代码默认的归一化为 null,保证 overridden 只数真实差异)。
   *  jsonFieldDescs 只保留代码 jsonFields 内且与默认不同的键(字段名单源在代码);任何保存都清 legacy 整段列(保存即迁移)。 */
  async setSkillOverride(input: {
    skill: string;
    systemBackground?: string | null;
    systemOutput?: string | null;
    systemForbidden?: string | null;
    jsonFieldDescs?: Record<string, string> | null;
    examplePos?: string | null;
    exampleNeg?: string | null;
    userTemplate?: string | null;
    format?: string | null;
    maxTokens?: number | null;
    temperature?: number | null;
  }) {
    const def = SKILLS[input.skill];
    if (!def) throw new NotFoundException(`未知 skill "${input.skill}"`);
    const norm = (v: string | null | undefined, dflt: string) => (v == null || v === dflt ? null : v);
    // 正反例:NULL=还原默认;空串保留落库=显式清除(默认带反例的 skill 可清掉,如 scene 禁人物示范)
    const normOptional = (v: string | null | undefined, dflt: string) => (v == null || v === dflt ? null : v);
    const descDefaults = new Map((def.jsonFields ?? []).map((f) => [f.name, f.desc]));
    const fieldDescs =
      input.jsonFieldDescs == null
        ? null
        : Object.fromEntries(
            Object.entries(input.jsonFieldDescs).filter(([name, desc]) => descDefaults.has(name) && desc !== descDefaults.get(name)),
          );
    await db
      .insert(cLlmSkills)
      .values({
        skill: input.skill,
        // 保存即迁移:整段 legacy 列清空,结构化列接管
        systemPrompt: null,
        systemBackground: norm(input.systemBackground, def.systemBackground),
        systemOutput: norm(input.systemOutput, def.systemOutput),
        systemForbidden: norm(input.systemForbidden, def.systemForbidden),
        jsonFieldDescs: fieldDescs != null && Object.keys(fieldDescs).length > 0 ? fieldDescs : null,
        examplePos: normOptional(input.examplePos, def.examplePos ?? ""),
        exampleNeg: normOptional(input.exampleNeg, def.exampleNeg ?? ""),
        userTemplate: norm(input.userTemplate, def.userTemplate),
        format: norm(input.format, def.format),
        maxTokens: input.maxTokens == null || input.maxTokens === def.maxTokens ? null : input.maxTokens,
        temperature:
          input.temperature == null || input.temperature === def.temperature
            ? null
            : Math.round(input.temperature * 100),
      })
      .onConflictDoUpdate({
        target: cLlmSkills.skill,
        set: {
          systemPrompt: sql`NULL`,
          systemBackground: sql`excluded.system_background`,
          systemOutput: sql`excluded.system_output`,
          systemForbidden: sql`excluded.system_forbidden`,
          jsonFieldDescs: sql`excluded.json_field_descs`,
          examplePos: sql`excluded.example_pos`,
          exampleNeg: sql`excluded.example_neg`,
          userTemplate: sql`excluded.user_template`,
          format: sql`excluded.format`,
          maxTokens: sql`excluded.max_tokens`,
          temperature: sql`excluded.temperature`,
          updatedAt: new Date(),
        },
      });
    return { ok: true };
  }

  /** skill 执行时读取覆盖层(无则 null) */
  async getSkillOverride(skill: string) {
    return (await db.select().from(cLlmSkills).where(eq(cLlmSkills.skill, skill)).limit(1))[0] ?? null;
  }

  /**
   * 单次(非流式)skill 执行:整体结果返回,不建 SSE(给视频 prompt 生成等需要完整产物/JSON 的调用方)。
   * text skill → data=正文(chat 已滤推理段);json skill → 传 schema,经 generateStructured 校验解析。
   */
  async runSkillOnce<T = string>(
    skill: string,
    input: Record<string, unknown>,
    opts: { userId?: string; projectId?: string; schema?: ZodType<T>; signal?: AbortSignal; modelId?: string } = {},
  ): Promise<{ data: T; usage?: TokenUsage; imagesUsed: boolean }> {
    opts.signal?.throwIfAborted();
    const def = SKILLS[skill];
    if (!def) throw new NotFoundException(`未知 skill "${skill}"`);

    // modelId:创作者为写提示词选的文本模型(第 2B 期),缺省走 skill 路由
    const [resolved, override] = await Promise.all([this.resolve(skill, opts.modelId ? { modelId: opts.modelId } : {}), this.getSkillOverride(skill)]);
    // 附图:渠道不支持图片时去掉图(不让渠道报错),并通过 imagesUsed 告知调用方
    const vision = resolved.provider.capabilities().vision === true;
    const withImages = vision && (def.images?.(input).length ?? 0) > 0;
    if (!vision && def.images?.(input).length) {
      log.warn(`skill "${skill}" 模型 ${resolved.model} 不支持图片输入,已只用文字`, { skill, model: resolved.model });
    }
    const messages = buildMessages(def, override, { ...input, ...(vision ? {} : { images: [] }), projectId: opts.projectId });
    // 参数三级优先(ADR-032):skill 覆盖 > 路由 > 代码默认——skill 页所见即所得,路由退为渠道默认
    const req = this.fitRequest(resolved.provider, resolved.model, skill, {
      model: resolved.model,
      signal: opts.signal,
      messages,
      maxTokens: override?.maxTokens ?? resolved.maxTokens ?? def.maxTokens,
      temperature:
        override?.temperature != null ? override.temperature / 100 : resolved.temperature ?? def.temperature,
      ...(def.effort ? { effort: def.effort } : {}),
    });
    const provider = this.quota.meteredProvider(resolved, { userId: opts.userId, projectId: opts.projectId, skill });
    if (opts.schema) return { ...(await generateStructured(provider, req, opts.schema)), imagesUsed: withImages };
    const out = await provider.chat(req);
    return { data: out.content as T, usage: out.usage, imagesUsed: withImages };
  }
}

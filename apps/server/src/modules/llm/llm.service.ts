/**
 * LLM 模块(ADR-019):skill 的默认模型(路由)+ 创作端 skill 执行 + 创作端可选模型列表。
 * 渠道与模型的后台管理在 ./ai-config.service.ts(ADR-082);密钥 AES-256-GCM 加密落库,只写不读。
 * skill registry(默认模板/变量逻辑)在 ./skills.ts 进 git;admin /admin/llm/skills 可覆盖文案与输出格式(ADR-020)。
 */
import { BadRequestException, Injectable, NotFoundException, ServiceUnavailableException } from "@nestjs/common";
import {
  createChatProvider,
  degradeChatRequest,
  generateStructured,
  supportsChat,
  type ChatRequest,
  type LLMProvider,
  type TokenUsage,
} from "@actiwave/llm";
import type { ZodType } from "zod";
import { cAiChannels, cAiModels, cLlmRoutes, cLlmSkills, cLlmUsage, cProjects } from "@actiwave/db";
import { channelCooling, modelUnavailable } from "@actiwave/db/ai";
import { freezeModel } from "@actiwave/db/budget";
import { costToCnyMilli, priceAmount } from "@actiwave/db/price";
import { log } from "../../common/log";
import { db } from "../../infra/db/client";
import { and, asc, desc, eq, inArray, sql } from "drizzle-orm";
import { SKILLS, buildMessages, legacySystemOverride, LEGACY_FLAT_SYSTEM_PROMPTS, LEGACY_FLAT_USER_TEMPLATES } from "./skills";
import { QuotaService, type MeteredRoute } from "./quota.service";
import { decryptApiKey } from "./ai-config.service";
import { imageCapabilitiesOf, videoCapabilitiesOf } from "@actiwave/generation";
import type { ImageModelOption, TextModelOption, VideoModelOption } from "@actiwave/api";

/** 写一次提示词的常见用量(估价用,没有实测):输入约 2500 token,输出约 1500 token */
const PROMPT_WRITE_INPUT_TOKENS = 2500;
const PROMPT_WRITE_OUTPUT_TOKENS = 1500;

export { decryptApiKey, encryptApiKey, maskApiKey } from "./ai-config.service";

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
      INSERT INTO c_llm_routes (skill, model_key)
      SELECT s.skill, r.model_key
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
      INSERT INTO c_llm_routes (skill, model_key)
      SELECT 'storyline.backdrop', r.model_key
      FROM c_llm_routes r
      WHERE r.skill = 'shot.beat.frame'
      ON CONFLICT (skill) DO NOTHING
    `);
    // profile.expand 按类型拆分(2026-09-09):旧单键路由复制到三个新键后删除;
    // skill 模板不物化进 c_llm_skills(代码默认即源,admin 编辑时才 upsert 落库,演进改代码即生效)
    await db.execute(sql`
      INSERT INTO c_llm_routes (skill, model_key, max_tokens, temperature)
      SELECT s.skill, r.model_key, r.max_tokens, r.temperature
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
      INSERT INTO c_llm_routes (skill, model_key, max_tokens, temperature)
      SELECT 'shot.beat.videoprompt', r.model_key, r.max_tokens, r.temperature
      FROM c_llm_routes r
      WHERE r.skill = 'codex.entity.character.profile.expand'
      ON CONFLICT (skill) DO NOTHING
    `);
    // 画面提示词从 shot.beat.videoprompt 拆出(分镜改版第 2B 期):复制它的路由(须排在上一段之后)
    await db.execute(sql`
      INSERT INTO c_llm_routes (skill, model_key, max_tokens, temperature)
      SELECT 'shot.beat.imageprompt', r.model_key, r.max_tokens, r.temperature
      FROM c_llm_routes r
      WHERE r.skill = 'shot.beat.videoprompt'
      ON CONFLICT (skill) DO NOTHING
    `);
    // 新建向导 skill(ADR-038):复制 chat 主路由的模型指向,但**不带 max_tokens/temperature**——
    // 参数三级优先(路由>代码默认)下,继承 profile.expand 的 4000 会把向导大 JSON 的生成在
    // 思考段掐死(finish=length,实测教训);向导各 skill 的 token 预算差异大,以代码默认为单源。
    await db.execute(sql`
      INSERT INTO c_llm_routes (skill, model_key)
      SELECT s.skill, r.model_key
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
      INSERT INTO c_llm_routes (skill, model_key)
      SELECT 'work.theme', r.model_key
      FROM c_llm_routes r
      WHERE r.skill = 'codex.entity.character.profile.expand'
      ON CONFLICT (skill) DO NOTHING
    `);
    // 图鉴与结局文字起草(ADR-063 C4):同样复制 chat 主路由的模型指向、不带参数(以代码默认为单源)
    await db.execute(sql`
      INSERT INTO c_llm_routes (skill, model_key)
      SELECT s.skill, r.model_key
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
      INSERT INTO c_llm_routes (skill, model_key)
      SELECT 'chapter.recap', r.model_key
      FROM c_llm_routes r
      WHERE r.skill = 'ending.echoes'
      ON CONFLICT (skill) DO NOTHING
    `);
    // 作品内容翻译(ADR-074 第 2 期):复制 chat 主路由的模型指向、不带参数;admin 可改指更擅长翻译的模型
    await db.execute(sql`
      INSERT INTO c_llm_routes (skill, model_key)
      SELECT 'work.translate', r.model_key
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

  /** 某 skill 的路由(默认模型 + 参数);没配返回 null */
  private async routeOf(skill: string) {
    const [route] = await db.select().from(cLlmRoutes).where(eq(cLlmRoutes.skill, skill)).limit(1);
    return route ?? null;
  }

  /**
   * 解析一次文本调用用哪个模型(ADR-082):modelKey 是创作者点名的模型(写提示词时选的),不传走 skill 的默认模型(路由)。
   * 点名的模型要开放给创作者,或者就是这个 skill 的默认模型;已下线、渠道停用不受理(创作者换一个),渠道冷却时提示稍后再试。
   */
  async resolve(skill: string, opts: { modelKey?: string } = {}): Promise<MeteredRoute & { model: string; maxTokens?: number; temperature?: number }> {
    const route = await this.routeOf(skill);
    const key = opts.modelKey ?? route?.modelKey;
    if (!key) throw new NotFoundException(`skill "${skill}" 未配置默认模型(后台「技能」)`);
    const [row] = await db
      .select({ model: cAiModels, channel: cAiChannels })
      .from(cAiModels)
      .innerJoin(cAiChannels, eq(cAiChannels.id, cAiModels.channelId))
      .where(eq(cAiModels.key, key))
      .limit(1);
    if (!row || row.model.modality !== "chat") {
      if (opts.modelKey) throw new BadRequestException("所选的文本模型不存在,请换一个模型");
      throw new NotFoundException(`skill "${skill}" 的默认模型不是文本模型(后台「技能」)`);
    }
    if (opts.modelKey && row.model.scope === "internal" && route?.modelKey !== row.model.key) {
      throw new BadRequestException(`模型「${row.model.name}」没有开放给创作者,请换一个模型`);
    }
    const unavailable = modelUnavailable(row.model, row.channel);
    if (unavailable) {
      if (opts.modelKey && !channelCooling(row.channel)) throw new BadRequestException(unavailable);
      throw new ServiceUnavailableException(unavailable);
    }
    return {
      provider: this.instantiate(row.channel.protocol, row.channel.baseUrl, row.channel.apiKeyEnc),
      channelId: row.channel.id,
      modelKey: row.model.key,
      context: freezeModel(row.model, row.channel),
      model: row.model.upstream,
      maxTokens: route?.maxTokens ?? undefined,
      temperature: route?.temperature != null ? route.temperature / 100 : undefined,
    };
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
   * 创作端某个模态能选的模型(ADR-082):开放给创作者的,加上 skill 的默认模型(哪怕仅限技能内部,不选时本来就用它),
   * 再加上已下线的(标 offline,选择器只在作品还选着它时显示成灰色「（已下线）」)。默认模型排第一,其余按后台排序。
   */
  private async creatorModels(modality: "chat" | "image" | "video", defaultSkill: string) {
    const [rows, route] = await Promise.all([
      db
        .select({ model: cAiModels, channel: cAiChannels })
        .from(cAiModels)
        .innerJoin(cAiChannels, eq(cAiChannels.id, cAiModels.channelId))
        .where(eq(cAiModels.modality, modality))
        .orderBy(asc(cAiModels.sort), asc(cAiModels.createdAt)),
      this.routeOf(defaultSkill),
    ]);
    const defaultKey = route?.modelKey ?? null;
    return rows
      .filter(({ model }) => model.scope !== "internal" || model.key === defaultKey)
      .map(({ model, channel }) => ({
        model,
        channel,
        isDefault: model.key === defaultKey,
        offline: model.scope === "offline" || !channel.enabled,
      }))
      .sort((a, b) => Number(b.isDefault) - Number(a.isDefault));
  }

  /** 生成区可选的视频模型(ADR-078/082):能力表认识的;video.beat 的默认模型标为缺省 */
  async listVideoModels(): Promise<{ items: VideoModelOption[] }> {
    const items: VideoModelOption[] = [];
    for (const { model, channel, isDefault, offline } of await this.creatorModels("video", "video.beat")) {
      const capabilities = videoCapabilitiesOf(channel.protocol, model.upstream);
      if (!capabilities) continue;
      const { imageInput: _imageInput, ...caps } = capabilities;
      items.push({
        key: model.key, label: model.name, note: model.note, isDefault, ...(offline ? { offline } : {}),
        capabilities: caps, cost: { table: model.cost, currency: channel.currency },
      });
    }
    return { items };
  }

  /** AI 图片节点可选的出图模型:能力表认识的;shot.beat.frame 的默认模型标为缺省 */
  async listImageModels(): Promise<{ items: ImageModelOption[] }> {
    const items: ImageModelOption[] = [];
    for (const { model, channel, isDefault, offline } of await this.creatorModels("image", "shot.beat.frame")) {
      const caps = imageCapabilitiesOf(channel.protocol, model.upstream);
      if (!caps) continue;
      items.push({
        key: model.key, label: model.name, note: model.note, isDefault, ...(offline ? { offline } : {}),
        perImageMilli: costToCnyMilli(priceAmount(model.cost, { images: 1 }), channel.currency), subjectRefs: caps.subjectRefs,
      });
    }
    return { items };
  }

  /**
   * 写提示词可选的文本模型(分镜改版第 2B 期):渠道协议能跑文本的。
   * 估价按写一次提示词的常见用量(输入约 2500、输出约 1500 token)乘成本价,没有实测。写提示词的默认模型标为缺省。
   */
  async listTextModels(): Promise<{ items: TextModelOption[] }> {
    const items: TextModelOption[] = [];
    for (const { model, channel, isDefault, offline } of await this.creatorModels("chat", "shot.beat.videoprompt")) {
      if (!supportsChat(channel.protocol)) continue;
      const micro = priceAmount(model.cost, { inputTokens: PROMPT_WRITE_INPUT_TOKENS, outputTokens: PROMPT_WRITE_OUTPUT_TOKENS });
      items.push({
        key: model.key, label: model.name, note: model.note, isDefault, ...(offline ? { offline } : {}),
        estimateMilli: costToCnyMilli(micro, channel.currency),
      });
    }
    return { items };
  }

  /** admin:给 skill 指定默认模型和参数。已下线的模型不能做默认 */
  async setRoute(input: { skill: string; modelKey: string; maxTokens?: number; temperature?: number }) {
    const [model] = await db.select().from(cAiModels).where(eq(cAiModels.key, input.modelKey)).limit(1);
    if (!model) throw new BadRequestException(`模型「${input.modelKey}」不存在`);
    if (model.scope === "offline") throw new BadRequestException(`模型「${model.name}」已下线,不能做默认模型`);
    await db
      .insert(cLlmRoutes)
      .values({
        skill: input.skill,
        modelKey: input.modelKey,
        maxTokens: input.maxTokens,
        temperature: input.temperature !== undefined ? Math.round(input.temperature * 100) : undefined,
      })
      .onConflictDoUpdate({
        target: cLlmRoutes.skill,
        // excluded.* = 本次 insert 值:切换路由时未传的参数一并清空(旧值残留曾漏掉 temperature)
        set: {
          modelKey: input.modelKey,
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
        .select({ skill: cLlmRoutes.skill, modelKey: cLlmRoutes.modelKey, model: cAiModels.name })
        .from(cLlmRoutes)
        .innerJoin(cAiModels, eq(cLlmRoutes.modelKey, cAiModels.key))
        .orderBy(asc(cLlmRoutes.skill)),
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
    opts: { userId?: string; projectId?: string; schema?: ZodType<T>; signal?: AbortSignal; modelKey?: string } = {},
  ): Promise<{ data: T; usage?: TokenUsage; imagesUsed: boolean }> {
    opts.signal?.throwIfAborted();
    const def = SKILLS[skill];
    if (!def) throw new NotFoundException(`未知 skill "${skill}"`);

    // modelKey:创作者为写提示词选的文本模型(第 2B 期),缺省走 skill 的默认模型
    const [resolved, override] = await Promise.all([this.resolve(skill, opts.modelKey ? { modelKey: opts.modelKey } : {}), this.getSkillOverride(skill)]);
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

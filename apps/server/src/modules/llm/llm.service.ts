/**
 * LLM 模块(ADR-019):渠道/模型/路由的 admin CRUD + 创作端 skill 执行。
 * 密钥 AES-256-GCM 加密落库(APP_SECRET),只写不读(接口永不回传明文)。
 * skill registry(默认模板/变量逻辑)在 ./skills.ts 进 git;admin /admin/llm/skills 可覆盖文案与输出格式(ADR-020)。
 */
import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";
import { BadRequestException, Injectable, NotFoundException } from "@nestjs/common";
import { MockProvider, MiniMaxProvider, type LLMProvider } from "@actiwave/llm";
import { MockImageGenerator, MiniMaxImageGenerator, type ImageGenerator } from "@actiwave/generation";
import { cLlmModels, cLlmProviders, cLlmRoutes, cLlmSkills, cLlmUsage } from "@actiwave/db";
import { db } from "../../infra/db/client";
import { and, eq, sql } from "drizzle-orm";
import { AuthUser } from "../../common/decorators/current-user.decorator";
import { SKILLS } from "./skills";

// ---------- 密钥加密(只写不读:解密仅在 server 内调 provider 时发生) ----------

function secretKey(): Buffer {
  const secret = process.env.APP_SECRET ?? "";
  if (!secret) throw new Error("APP_SECRET 未配置,无法加解密 LLM 渠道密钥");
  return createHash("sha256").update(secret).digest();
}

export function encryptApiKey(plain: string): string {
  const iv = randomBytes(12);
  const enc = createCipheriv("aes-256-gcm", secretKey(), iv);
  const body = Buffer.concat([enc.update(plain, "utf8"), enc.final()]);
  return `${iv.toString("base64")}.${enc.getAuthTag().toString("base64")}.${body.toString("base64")}`;
}

export function decryptApiKey(enc: string): string {
  const [iv, tag, body] = enc.split(".");
  if (!iv || !tag || !body) throw new Error("LLM 渠道密钥数据损坏");
  const dec = createDecipheriv("aes-256-gcm", secretKey(), Buffer.from(iv, "base64"));
  dec.setAuthTag(Buffer.from(tag, "base64"));
  return Buffer.concat([dec.update(Buffer.from(body, "base64")), dec.final()]).toString("utf8");
}

export function maskApiKey(_enc: string): string {
  return "sk-****(已加密保存)";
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
  /** 解析某 skill 的路由 → 实例化 provider(进程内缓存 provider 实例,配置改动即失效重建) */
  async resolve(skill: string): Promise<{ provider: LLMProvider; model: string; maxTokens?: number; temperature?: number }> {
    const rows = await db
      .select({ route: cLlmRoutes, model: cLlmModels, provider: cLlmProviders })
      .from(cLlmRoutes)
      .innerJoin(cLlmModels, eq(cLlmRoutes.modelId, cLlmModels.id))
      .innerJoin(cLlmProviders, eq(cLlmModels.providerId, cLlmProviders.id))
      .where(and(eq(cLlmRoutes.skill, skill), eq(cLlmProviders.enabled, true), eq(cLlmModels.enabled, true)))
      .limit(1);
    const row = rows[0];
    if (!row) {
      throw new NotFoundException(`skill "${skill}" 未配置模型路由(admin /admin/llm)`);
    }
    return {
      provider: this.instantiate(row.provider.type, row.provider.baseUrl, row.provider.apiKeyEnc),
      model: row.model.model,
      maxTokens: row.route.maxTokens ?? undefined,
      temperature: row.route.temperature !== null ? row.route.temperature / 100 : undefined,
    };
  }

  private instantiate(type: string, baseUrl: string, apiKeyEnc: string): LLMProvider {
    const apiKey = decryptApiKey(apiKeyEnc);
    switch (type) {
      case "minimax":
        return new MiniMaxProvider({ apiKey, baseUrl });
      case "mock":
        return new MockProvider();
      default:
        throw new BadRequestException(`未知的 LLM 渠道类型 "${type}"`);
    }
  }

  /** 图片生成器(同渠道同 key;image 端点在生成适配器,不在 LLM provider) */
  async resolveImageGenerator(skill: string): Promise<{ generator: ImageGenerator; model: string }> {
    const rows = await db
      .select({ route: cLlmRoutes, model: cLlmModels, provider: cLlmProviders })
      .from(cLlmRoutes)
      .innerJoin(cLlmModels, eq(cLlmRoutes.modelId, cLlmModels.id))
      .innerJoin(cLlmProviders, eq(cLlmModels.providerId, cLlmProviders.id))
      .where(and(eq(cLlmRoutes.skill, skill), eq(cLlmProviders.enabled, true), eq(cLlmModels.enabled, true)))
      .limit(1);
    const row = rows[0];
    if (!row) {
      throw new NotFoundException(`skill "${skill}" 未配置模型路由(admin /admin/llm)`);
    }
    const apiKey = decryptApiKey(row.provider.apiKeyEnc);
    const generator =
      row.provider.type === "minimax"
        ? new MiniMaxImageGenerator({ apiKey, baseUrl: row.provider.baseUrl })
        : new MockImageGenerator();
    return { generator, model: row.model.model };
  }

  /** 用量落库(失败不阻塞主流程;成本=token×单价,毫元) */
  async recordUsage(input: {
    userId?: string;
    projectId?: string;
    skill: string;
    model: string;
    promptTokens: number;
    completionTokens: number;
  }): Promise<void> {
    try {
      // 单价按模型名快照查(模型可能已删,查不到就记 0 成本,token 仍留痕)
      const m = (
        await db
          .select({ model: cLlmModels, provider: cLlmProviders })
          .from(cLlmModels)
          .innerJoin(cLlmProviders, eq(cLlmModels.providerId, cLlmProviders.id))
          .where(eq(cLlmModels.model, input.model))
          .limit(1)
      )[0];
      const costMilli = m
        ? Math.ceil(
            ((input.promptTokens * (m.model.pricePromptMilli ?? 0) +
              input.completionTokens * (m.model.priceCompletionMilli ?? 0)) /
              1000),
          )
        : 0;
      await db.insert(cLlmUsage).values({
        userId: input.userId,
        projectId: input.projectId,
        skill: input.skill,
        model: input.model,
        promptTokens: input.promptTokens,
        completionTokens: input.completionTokens,
        costMilli,
      });
    } catch {
      // 用量记录是旁路,失败不影响主流程
    }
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
    const ok = (await db.delete(cLlmProviders).where(eq(cLlmProviders.id, id)).returning()).length > 0;
    if (!ok) throw new NotFoundException("渠道不存在");
    return { ok: true };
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

  async listModels() {
    const rows = await db
      .select({ model: cLlmModels, providerName: cLlmProviders.name })
      .from(cLlmModels)
      .innerJoin(cLlmProviders, eq(cLlmModels.providerId, cLlmProviders.id))
      .orderBy(cLlmModels.createdAt);
    return { items: rows.map((r) => ({ ...r.model, providerName: r.providerName })) };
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

  /** admin:用量流水(新→旧,截断 100) */
  async listUsage() {
    const rows = await db.select().from(cLlmUsage).orderBy(cLlmUsage.createdAt).limit(100);
    return {
      items: rows.map((r) => ({ ...r, createdAt: r.createdAt.toISOString() })).reverse(),
    };
  }

  /** admin:skill 配置视图 = 代码默认 + DB 覆盖字段级合并(overridden 标记哪些字段被 admin 改过) */
  async listSkills() {
    const overrides = await db.select().from(cLlmSkills);
    const byKey = new Map(overrides.map((r) => [r.skill, r]));
    return {
      items: Object.values(SKILLS).map((s) => {
        const o = byKey.get(s.key);
        return {
          key: s.key,
          summary: s.summary,
          vars: [...s.vars],
          systemPrompt: o?.systemPrompt ?? s.systemPrompt,
          userTemplate: o?.userTemplate ?? s.userTemplate,
          format: (o?.format ?? s.format) as "text" | "json",
          maxTokens: s.maxTokens,
          temperature: s.temperature,
          overridden: {
            systemPrompt: o?.systemPrompt != null,
            userTemplate: o?.userTemplate != null,
            format: o?.format != null,
          },
        };
      }),
    };
  }

  /** admin:保存 skill 覆盖(skill 必须在代码 registry;前端全量提交,值=代码默认的归一化为 null,保证 overridden 只数真实差异) */
  async setSkillOverride(input: {
    skill: string;
    systemPrompt?: string | null;
    userTemplate?: string | null;
    format?: string | null;
  }) {
    const def = SKILLS[input.skill];
    if (!def) throw new NotFoundException(`未知 skill "${input.skill}"`);
    const norm = (v: string | null | undefined, dflt: string) => (v == null || v === dflt ? null : v);
    await db
      .insert(cLlmSkills)
      .values({
        skill: input.skill,
        systemPrompt: norm(input.systemPrompt, def.systemPrompt),
        userTemplate: norm(input.userTemplate, def.userTemplate),
        format: norm(input.format, def.format),
      })
      .onConflictDoUpdate({
        target: cLlmSkills.skill,
        set: {
          systemPrompt: sql`excluded.system_prompt`,
          userTemplate: sql`excluded.user_template`,
          format: sql`excluded.format`,
          updatedAt: new Date(),
        },
      });
    return { ok: true };
  }

  /** skill 执行时读取覆盖层(无则 null) */
  async getSkillOverride(skill: string) {
    return (await db.select().from(cLlmSkills).where(eq(cLlmSkills.skill, skill)).limit(1))[0] ?? null;
  }
}

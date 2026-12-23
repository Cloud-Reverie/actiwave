/**
 * 人设与做事侧重(小秘书区 · 人设页,Cynthia 2026-12-20):预置人设三个,创作者另可自定义几个(名额看后台设置,可按套餐覆盖)。
 * - 用着的人设记在偏好里(预置人设的 id 或自定义人设的 id);那个自定义人设删了就回到默认人设。
 * - 发起一轮时把用着的人设(自定义的抄下内容)和侧重抄进运行记录,之后改人设不影响这一轮。
 * - 「试一句」:按还没保存的内容让小秘书的模型说一句示例汇报,按小秘书发起计费(从秘书池扣),不进任何对话。
 */
import { ConflictException, Injectable, NotFoundException, ServiceUnavailableException } from "@nestjs/common";
import { randomUUID } from "node:crypto";
import { and, asc, count, eq, sql } from "drizzle-orm";
import type { AssistantCustomPersona, AssistantPersonaPreview, AssistantPersonas } from "@actiwave/api";
import {
  customView, DEFAULT_PERSONA, isPresetId, PERSONA_IDS, PERSONAS, personaSlots, presetView, previewPrompt, readSettings, readTraits,
  type CustomPersonaSpec, type PersonaView, type TraitId, type VoiceSource,
} from "@actiwave/assistant";
import { cAiLedger, cAiUserPlans, cAssistantControl, cAssistantPersonas, cAssistantPrefs, type CAssistantPersonaRow } from "@actiwave/db";
import type { AuthUser } from "../../common/decorators/current-user.decorator";
import { db } from "../../infra/db/client";
import { LlmService } from "../llm/llm.service";
import { QuotaService } from "../llm/quota.service";
import { ASSISTANT_SKILL } from "./metering";

/** 一位创作者现在用的人设和偏好 */
export interface UserVoice {
  /** 用着的人设:预置人设的 id,或自定义人设的 id */
  personaId: string;
  view: PersonaView;
  source: VoiceSource;
  /** 自定义人设的内容(抄进运行记录);预置人设为 null */
  custom: CustomPersonaSpec | null;
  traits: TraitId[];
  mode: "preview" | "direct";
  /** 自己设的每轮点数上限(毫点),代替平台的费用软上限;null = 按平台的 */
  turnLimitMpt: number | null;
}

const specOf = (row: CAssistantPersonaRow): CustomPersonaSpec => ({
  name: row.name, glyph: row.glyph, color: row.color as CustomPersonaSpec["color"], tempers: row.tempers as CustomPersonaSpec["tempers"],
  customTemper: row.customTemper, background: row.background, style: row.style,
});

export function customPersonaView(row: CAssistantPersonaRow): AssistantCustomPersona {
  const spec = specOf(row);
  return {
    id: row.id, ...spec, sample: row.sample, view: customView({ ...spec, id: row.id, sample: row.sample }),
    createdAt: row.createdAt.toISOString(), updatedAt: row.updatedAt.toISOString(),
  };
}

@Injectable()
export class AssistantPersonasService {
  constructor(
    private readonly llm: LlmService,
    private readonly quota: QuotaService,
  ) {}

  /** 用着的人设、侧重和模式;自定义人设不在了(删了、不是自己的)按默认人设 */
  async voiceOf(userId: string): Promise<UserVoice> {
    const [prefs] = await db.select().from(cAssistantPrefs).where(eq(cAssistantPrefs.userId, userId));
    const traits = readTraits(prefs?.traits);
    const mode = prefs?.mode ?? "preview";
    const turnLimitMpt = prefs?.turnLimitMpt ?? null;
    const ref = prefs?.persona ?? DEFAULT_PERSONA;
    if (!isPresetId(ref)) {
      const [row] = /^[0-9a-f-]{36}$/i.test(ref)
        ? await db.select().from(cAssistantPersonas).where(and(eq(cAssistantPersonas.id, ref), eq(cAssistantPersonas.userId, userId)))
        : [];
      if (row) {
        const spec = specOf(row);
        return { personaId: row.id, view: customView({ ...spec, id: row.id, sample: row.sample }), source: { kind: "custom", spec }, custom: spec, traits, mode, turnLimitMpt };
      }
    }
    const id = isPresetId(ref) ? ref : DEFAULT_PERSONA;
    return { personaId: id, view: presetView(id), source: { kind: "preset", persona: PERSONAS[id] }, custom: null, traits, mode, turnLimitMpt };
  }

  private async slotsOf(userId: string): Promise<number> {
    const [control] = await db.select().from(cAssistantControl).where(eq(cAssistantControl.id, "global"));
    const [plan] = await db.select({ planId: cAiUserPlans.planId }).from(cAiUserPlans).where(eq(cAiUserPlans.userId, userId));
    return personaSlots(readSettings(control?.settings).settings, plan?.planId ?? null);
  }

  async list(user: AuthUser): Promise<AssistantPersonas> {
    const rows = await db.select().from(cAssistantPersonas).where(eq(cAssistantPersonas.userId, user.id)).orderBy(asc(cAssistantPersonas.createdAt));
    const voice = await this.voiceOf(user.id);
    return {
      presets: PERSONA_IDS.map((id) => presetView(id)),
      custom: rows.map(customPersonaView),
      slots: await this.slotsOf(user.id),
      current: voice.personaId,
      traits: voice.traits,
    };
  }

  async create(user: AuthUser, body: CustomPersonaSpec & { sample?: string }): Promise<AssistantCustomPersona> {
    const slots = await this.slotsOf(user.id);
    const row = await db.transaction(async (tx) => {
      // 同一个人同时点两次「保存」不会多建
      await tx.execute(sqlLock(user.id));
      const [{ n }] = await tx.select({ n: count() }).from(cAssistantPersonas).where(eq(cAssistantPersonas.userId, user.id)) as [{ n: number }];
      if (n >= slots) throw new ConflictException(slots ? `自定义人设最多 ${slots} 个,先删掉一个再建` : "现在不能新建自定义人设");
      const [created] = await tx.insert(cAssistantPersonas).values({ userId: user.id, ...fields(body), sample: body.sample ?? "" }).returning();
      return created!;
    });
    return customPersonaView(row);
  }

  async update(user: AuthUser, id: string, body: CustomPersonaSpec & { sample?: string }): Promise<AssistantCustomPersona> {
    const [row] = await db.update(cAssistantPersonas)
      .set({ ...fields(body), ...(body.sample !== undefined ? { sample: body.sample } : {}), updatedAt: new Date() })
      .where(and(eq(cAssistantPersonas.id, id), eq(cAssistantPersonas.userId, user.id))).returning();
    if (!row) throw new NotFoundException("人设不存在(或不属于你)");
    return customPersonaView(row);
  }

  /** 删掉一个自定义人设;正用着它的换回默认人设(已经跑过的轮次记着当时的内容,不受影响) */
  async remove(user: AuthUser, id: string): Promise<{ ok: boolean }> {
    await db.transaction(async (tx) => {
      const [row] = await tx.delete(cAssistantPersonas).where(and(eq(cAssistantPersonas.id, id), eq(cAssistantPersonas.userId, user.id))).returning({ id: cAssistantPersonas.id });
      if (!row) throw new NotFoundException("人设不存在(或不属于你)");
      await tx.update(cAssistantPrefs).set({ persona: DEFAULT_PERSONA, updatedAt: new Date() })
        .where(and(eq(cAssistantPrefs.userId, user.id), eq(cAssistantPrefs.persona, id)));
    });
    return { ok: true };
  }

  /** 偏好里要用的人设:预置人设,或自己的自定义人设 */
  async checkPersonaRef(userId: string, ref: string): Promise<void> {
    if (isPresetId(ref)) return;
    const [row] = await db.select({ id: cAssistantPersonas.id }).from(cAssistantPersonas).where(and(eq(cAssistantPersonas.id, ref), eq(cAssistantPersonas.userId, userId)));
    if (!row) throw new NotFoundException("人设不存在(或不属于你)");
  }

  /**
   * 试一句:用小秘书对话的模型按这份人设说一句示例汇报(不带工具和作品,输出上限 1024 tokens,通常不到 0.1 点)。
   * 按小秘书发起计费,从秘书池扣;额度不够时和对话一样报错。
   */
  async preview(user: AuthUser, spec: CustomPersonaSpec, enabled: boolean): Promise<AssistantPersonaPreview> {
    if (!enabled) throw new ServiceUnavailableException("小秘书还没开放");
    const prompt = previewPrompt({ kind: "custom", spec });
    const candidates = await this.llm.chatCandidates(ASSISTANT_SKILL);
    // 账本里这一次记在一个新的编号名下,事后按它查扣了多少点
    const ref = randomUUID();
    const out = await this.llm.withCandidates(ASSISTANT_SKILL, candidates, undefined, async (c) => {
      const provider = this.quota.meteredProvider(c, { userId: user.id, skill: ASSISTANT_SKILL, origin: "assistant", originRef: ref });
      return provider.chat({ model: c.model, messages: [{ role: "system", content: prompt.system }, { role: "user", content: prompt.user }], maxTokens: 1024 });
    });
    const [spent] = await db.select({ mpt: sql<string>`coalesce(sum(coalesce(${cAiLedger.chargedMpt}, ${cAiLedger.heldMpt}, 0)), 0)` }).from(cAiLedger)
      .where(and(eq(cAiLedger.payerId, user.id), eq(cAiLedger.originRef, ref)));
    const chatMpt = Number(spent?.mpt ?? 0);
    const reply = out.content.replace(/\s+/g, " ").trim().slice(0, 200);
    if (!reply) throw new ServiceUnavailableException("模型没有回话,稍后再试一次");
    return { reply, chatMpt };
  }
}

const fields = (spec: CustomPersonaSpec) => ({
  name: spec.name, glyph: spec.glyph, color: spec.color, tempers: [...spec.tempers], customTemper: spec.customTemper, background: spec.background, style: spec.style,
});

const sqlLock = (userId: string) => sql`select pg_advisory_xact_lock(hashtext(${`assistant-persona:${userId}`}))`;

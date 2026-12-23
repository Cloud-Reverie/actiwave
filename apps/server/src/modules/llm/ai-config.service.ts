/**
 * 渠道与模型的后台管理(ADR-082,计费改造第一期):/api/admin/ai/channels、/api/admin/ai/models。
 *
 * - 渠道 = 从哪儿买:协议、地址、密钥(只写不读)、结算币种、健康。就地改,有模型时不能改协议,有调用记录后不能改币种。
 * - 模型 = 平台卖的一个模型,绑定一个渠道;标识(key)是主键,创建后不能改。同一个上游模型走两个渠道就是两个模型。
 * - 删除只给从没用过的;用过的渠道停用、用过的模型下线。
 * - 售价(ADR-085):按系数(成本 × 系数折成点数,系数为空跟平台默认)或手填;成本、系数、汇率变了都出一版新售价(c_ai_prices)。
 */
import { BadRequestException, ConflictException, Injectable, NotFoundException } from "@nestjs/common";
import { asc, count, desc, eq, isNotNull, sql } from "drizzle-orm";
import { cAiChannels, cAiModels, cAiPrices, cAiSkillModels, cAiSkillSettings, cGenerationExecutions, type CAiChannelRow, type CAiControlRow, type CAiModelRow, users } from "@actiwave/db";
import { skillLabel } from "@actiwave/db/skills";
import { channelCooling, priceVersion, recordChannelFailure, recordChannelSuccess, modelDiscount, refreshSalePrices, saleOf, saleRatioPermille } from "@actiwave/db/ai";
import { readControl } from "@actiwave/db/credits";
import { checkPriceTable, normalizePriceTable, type PriceModality, type PriceTable } from "@actiwave/db/price";
import { createChatProvider, decryptSecret, encryptSecret, maskSecret, supportsChat } from "@actiwave/llm";
import { compactThresholdProblem } from "@actiwave/assistant";
import { imageCapabilitiesOf, videoCapabilitiesOf } from "@actiwave/generation";
import type {
  AiChannelCreateInput,
  AiChannelInfo,
  AiChannelTestResult,
  AiChannelUpdateInput,
  AiModelCopyInput,
  AiModelCreateInput,
  AiModelInfo,
  AiModelScope,
  AiModelUpdateInput,
  AiPriceVersion,
} from "@actiwave/api";
import { db } from "../../infra/db/client";
import { log } from "../../common/log";
import { autoContextWindow, contextLimitsOf } from "./context-window";
import { creatorLocalChannel } from "../codex-link/channel-info";
import { CREATOR_LOCAL } from "../codex-link/local-text";

// ---------- 密钥加密(实现在 @actiwave/llm,server/agent 共用;只写不读,接口永不回传明文) ----------

function appSecret(): string {
  const s = process.env.APP_SECRET ?? "";
  if (!s) throw new Error("APP_SECRET 未配置,无法加解密渠道密钥");
  return s;
}
export const encryptApiKey = (plain: string) => encryptSecret(plain, appSecret());
export const decryptApiKey = (enc: string) => decryptSecret(enc, appSecret());
export const maskApiKey = (enc: string) => maskSecret(enc);

/** 测试连通的超时 */
const TEST_TIMEOUT_MS = 20_000;

/** 数据库唯一约束冲突:返回约束名(不是冲突返回 null) */
function uniqueViolation(error: unknown): string | null {
  for (let e = error as { code?: string; constraint?: string; constraint_name?: string; cause?: unknown } | undefined, i = 0; e && i < 3; i++) {
    if (e.code === "23505") return e.constraint ?? e.constraint_name ?? "";
    e = e.cause as typeof e;
  }
  return null;
}
function foreignKeyViolation(error: unknown): boolean {
  for (let e = error as { code?: string; cause?: unknown } | undefined, i = 0; e && i < 3; i++) {
    if (e.code === "23503") return true;
    e = e.cause as typeof e;
  }
  return false;
}

/** 能力表认不认识这个模型(视频、图片认不出的不能开放给创作者,worker 也不会用错协议) */
export function modelKnown(protocol: string, modality: PriceModality, upstream: string): boolean {
  switch (modality) {
    case "chat":
      return supportsChat(protocol);
    case "video":
      return videoCapabilitiesOf(protocol, upstream) != null;
    case "image":
      return imageCapabilitiesOf(protocol, upstream) != null;
    case "audio":
      return protocol === "minimax" || protocol === "mock";
    default:
      return false;
  }
}

/** 视频模型的分档:分辨率、离散时长(配价时用) */
function modelTiers(protocol: string, modality: PriceModality, upstream: string): AiModelInfo["tiers"] {
  if (modality !== "video") return { resolutions: [], durations: [] };
  const caps = videoCapabilitiesOf(protocol, upstream);
  return { resolutions: caps?.resolutions ?? [], durations: caps?.durations ?? [] };
}

/** 「创作者本机」渠道上只有平台内置的两个模型(0056 种子) */
const LOCAL_MODELS_FIXED = "「创作者本机」渠道上只有平台内置的「我的 Codex · 文字」和「我的 Codex · 图片」,不能新增或复制模型";

/** 模态 → 后台显示用的中文 */
const MODALITY_NAME: Record<PriceModality, string> = { chat: "文本", image: "图片", video: "视频", audio: "配音", embedding: "向量" };

@Injectable()
export class AiConfigService {
  // ---------- 渠道 ----------

  async listChannels(): Promise<{ items: AiChannelInfo[] }> {
    const [rows, models, used] = await Promise.all([
      db.select().from(cAiChannels).orderBy(asc(cAiChannels.createdAt)),
      db.select({ channelId: cAiModels.channelId, n: count() }).from(cAiModels).groupBy(cAiModels.channelId),
      db.selectDistinct({ channelId: cGenerationExecutions.channelId }).from(cGenerationExecutions).where(isNotNull(cGenerationExecutions.channelId)),
    ]);
    const modelCount = new Map(models.map((m) => [m.channelId, Number(m.n)]));
    const usedSet = new Set(used.map((r) => r.channelId));
    const local = rows.find((r) => r.protocol === CREATOR_LOCAL);
    const localInfo = local ? await creatorLocalChannel(db, local.options) : null;
    return { items: rows.map((r) => this.channelInfo(r, modelCount.get(r.id) ?? 0, usedSet.has(r.id), r === local ? localInfo : null)) };
  }

  private channelInfo(r: CAiChannelRow, modelCount: number, used: boolean, local: AiChannelInfo["local"]): AiChannelInfo {
    return {
      id: r.id,
      name: r.name,
      vendor: r.vendor,
      protocol: r.protocol,
      baseUrl: r.baseUrl,
      apiKeyMasked: maskApiKey(r.apiKeyEnc),
      keyUpdatedAt: r.keyUpdatedAt.toISOString(),
      currency: r.currency,
      enabled: r.enabled,
      failStreak: r.failStreak,
      cooldownUntil: r.cooldownUntil && channelCooling(r) ? r.cooldownUntil.toISOString() : null,
      lastError: r.lastError,
      lastErrorAt: r.lastErrorAt?.toISOString() ?? null,
      modelCount,
      used,
      createdAt: r.createdAt.toISOString(),
      builtin: r.protocol === CREATOR_LOCAL,
      local,
    };
  }

  private async channelOr404(id: string): Promise<CAiChannelRow> {
    const [row] = await db.select().from(cAiChannels).where(eq(cAiChannels.id, id));
    if (!row) throw new NotFoundException("渠道不存在");
    return row;
  }

  private async channelUsage(id: string): Promise<{ models: number; used: boolean }> {
    const [m] = await db.select({ n: count() }).from(cAiModels).where(eq(cAiModels.channelId, id));
    const used = await db.select({ id: cGenerationExecutions.id }).from(cGenerationExecutions).where(eq(cGenerationExecutions.channelId, id)).limit(1);
    return { models: Number(m?.n ?? 0), used: used.length > 0 };
  }

  async createChannel(input: AiChannelCreateInput): Promise<{ id: string }> {
    try {
      const [row] = await db
        .insert(cAiChannels)
        .values({
          name: input.name.trim(),
          vendor: (input.vendor ?? "").trim(),
          protocol: input.protocol,
          baseUrl: input.baseUrl.trim(),
          apiKeyEnc: encryptApiKey(input.apiKey),
          currency: input.currency ?? "CNY",
        })
        .returning({ id: cAiChannels.id });
      return { id: row!.id };
    } catch (error) {
      if (uniqueViolation(error) != null) throw new ConflictException(`渠道「${input.name}」已经有了,换个名称`);
      throw error;
    }
  }

  /** 就地改渠道。换密钥、改地址、重新启用时清掉连续失败和冷却(修好了就该能马上用) */
  async updateChannel(id: string, input: AiChannelUpdateInput): Promise<{ ok: true }> {
    const row = await this.channelOr404(id);
    const local = row.protocol === CREATOR_LOCAL;
    if (local) {
      // 内置渠道没有供应商:不连地址、不存密钥、不结算,协议是平台认它的方式
      const locked = (input.protocol !== undefined && input.protocol !== row.protocol) || (input.baseUrl !== undefined && input.baseUrl.trim() !== row.baseUrl)
        || input.apiKey !== undefined || (input.currency !== undefined && input.currency !== row.currency);
      if (locked) throw new BadRequestException("「创作者本机」是平台内置渠道,协议、地址、密钥和币种不能改");
    } else if (input.options !== undefined) {
      throw new BadRequestException("这个渠道没有可调的设置");
    }
    const usage = await this.channelUsage(id);
    if (input.protocol !== undefined && input.protocol !== row.protocol && usage.models > 0) {
      throw new BadRequestException("渠道上还绑着模型,协议不能改(换协议请新建渠道,再把模型复制过去)");
    }
    if (input.currency !== undefined && input.currency !== row.currency && usage.used) {
      throw new BadRequestException("渠道已经有调用记录,结算币种不能改(成本记录按原币种记的)");
    }
    const reset =
      input.apiKey !== undefined ||
      (input.baseUrl !== undefined && input.baseUrl !== row.baseUrl) ||
      (input.enabled === true && !row.enabled);
    try {
      await db
        .update(cAiChannels)
        .set({
          ...(input.name !== undefined ? { name: input.name.trim() } : {}),
          ...(input.vendor !== undefined ? { vendor: input.vendor.trim() } : {}),
          ...(input.protocol !== undefined ? { protocol: input.protocol } : {}),
          ...(input.baseUrl !== undefined ? { baseUrl: input.baseUrl.trim() } : {}),
          ...(input.apiKey !== undefined ? { apiKeyEnc: encryptApiKey(input.apiKey), keyUpdatedAt: new Date() } : {}),
          ...(input.currency !== undefined ? { currency: input.currency } : {}),
          ...(input.enabled !== undefined ? { enabled: input.enabled } : {}),
          ...(local && input.options !== undefined ? { options: { ...row.options, ...input.options } } : {}),
          ...(reset ? { failStreak: 0, cooldownUntil: null } : {}),
          updatedAt: new Date(),
        })
        .where(eq(cAiChannels.id, id));
    } catch (error) {
      if (uniqueViolation(error) != null) throw new ConflictException(`渠道「${input.name}」已经有了,换个名称`);
      throw error;
    }
    // 币种变了,按系数定价的模型折点数的方式跟着变
    if (input.currency !== undefined && input.currency !== row.currency) await this.reprice();
    return { ok: true };
  }

  /** 重新算售价(keys 为空 = 全部模型),变了的出新版本 */
  private reprice(keys?: string[], actorId?: string | null) {
    return db.transaction((tx) => refreshSalePrices(tx, { keys, actorId }));
  }

  /** 只有没绑模型、没有调用记录的渠道能删;不想用了就停用 */
  async deleteChannel(id: string): Promise<{ ok: true }> {
    const row = await this.channelOr404(id);
    if (row.protocol === CREATOR_LOCAL) throw new BadRequestException("「创作者本机」是平台内置渠道,不能删;不想开放可以停用");
    const usage = await this.channelUsage(id);
    if (usage.models > 0) throw new BadRequestException("渠道上还绑着模型,先删掉或下线这些模型;不想用了可以停用渠道");
    if (usage.used) throw new BadRequestException("渠道已经有调用记录,不能删,可以停用");
    try {
      await db.delete(cAiChannels).where(eq(cAiChannels.id, id));
    } catch (error) {
      if (foreignKeyViolation(error)) throw new BadRequestException("渠道已经被引用,不能删,可以停用");
      throw error;
    }
    return { ok: true };
  }

  /**
   * 测试连通:优先调渠道的模型列表接口(免费、不产生费用,顺带核对文本模型在不在列表里);
   * 渠道没有列表接口(404)时,有文本模型就发一条极短的请求(几个 token)。
   * 结果计入渠道健康:通了清掉冷却,连不上、5xx 算一次失败。
   */
  async testChannel(id: string): Promise<AiChannelTestResult> {
    const channel = await this.channelOr404(id);
    if (channel.protocol === "mock") return { ok: true, kind: "probe", latencyMs: 0, message: "连通 · 模拟渠道" };
    if (channel.protocol === CREATOR_LOCAL) {
      // 没有上游可测:报一下现在有几台电脑连着
      const { devices } = await creatorLocalChannel(db, channel.options);
      return { ok: true, kind: "probe", latencyMs: 0, message: `平台内置 · 已连接 ${devices.linked} 台电脑,在线 ${devices.online} 台` };
    }
    let apiKey: string;
    try {
      apiKey = decryptApiKey(channel.apiKeyEnc);
    } catch {
      return { ok: false, kind: "probe", latencyMs: 0, message: "密钥数据损坏,请重新填写密钥" };
    }
    const models = await db.select().from(cAiModels).where(eq(cAiModels.channelId, id)).orderBy(asc(cAiModels.sort));
    const started = Date.now();
    const elapsed = () => Date.now() - started;
    const probe = await this.probeModelList(channel, apiKey).catch((err: unknown) => ({ error: err }));
    if ("error" in probe) {
      await recordChannelFailure(db, id, probe.error).catch((e) => log.warn(`渠道健康记录失败: ${String(e)}`));
      return { ok: false, kind: "probe", latencyMs: elapsed(), message: `连不上:${errorText(probe.error)}` };
    }
    if (probe.status === 401 || probe.status === 403 || probe.authFailed) {
      return { ok: false, kind: "probe", latencyMs: elapsed(), message: `密钥无效(${probe.status}${probe.detail ? ` ${probe.detail}` : ""})` };
    }
    if (probe.status === 429 || probe.status >= 500) {
      const err = Object.assign(new Error(`渠道返回 ${probe.status}`), { status: probe.status });
      await recordChannelFailure(db, id, err).catch((e) => log.warn(`渠道健康记录失败: ${String(e)}`));
      return { ok: false, kind: "probe", latencyMs: elapsed(), message: `渠道出错(${probe.status}${probe.detail ? ` ${probe.detail}` : ""})` };
    }
    if (probe.status >= 200 && probe.status < 300) {
      await recordChannelSuccess(db, id).catch((e) => log.warn(`渠道健康记录失败: ${String(e)}`));
      const listed = new Set(probe.ids.map((m) => m.toLowerCase()));
      // 有的渠道列表里只有文本模型(MiniMax),所以只核对文本模型
      const missing = listed.size
        ? models.filter((m) => m.modality === "chat" && m.scope !== "offline" && !listed.has(m.upstream.toLowerCase())).map((m) => m.upstream)
        : [];
      const tail = missing.length ? ` · 渠道的模型列表里没有:${missing.join("、")}` : "";
      return { ok: true, kind: "probe", latencyMs: elapsed(), message: `连通 · 查询接口 ${elapsed()} ms · 密钥有效${tail}` };
    }
    // 没有列表接口:有文本模型就发一条极短的请求
    const chat = models.find((m) => m.modality === "chat" && m.scope !== "offline");
    if (!chat || !supportsChat(channel.protocol)) {
      return { ok: true, kind: "probe", latencyMs: elapsed(), message: `地址能连上(${probe.status}),但这个渠道没有免费的查询接口,密钥没法验证` };
    }
    const chatStarted = Date.now();
    try {
      const provider = createChatProvider(channel.protocol, { apiKey, baseUrl: channel.baseUrl });
      await provider.chat({ model: chat.upstream, messages: [{ role: "user", content: "ping" }], maxTokens: 8, signal: AbortSignal.timeout(TEST_TIMEOUT_MS) });
      await recordChannelSuccess(db, id).catch((e) => log.warn(`渠道健康记录失败: ${String(e)}`));
      return { ok: true, kind: "chat", latencyMs: Date.now() - chatStarted, message: `连通 · 用「${chat.name}」发了一条极短的请求 · ${Date.now() - chatStarted} ms` };
    } catch (err) {
      await recordChannelFailure(db, id, err).catch((e) => log.warn(`渠道健康记录失败: ${String(e)}`));
      return { ok: false, kind: "chat", latencyMs: Date.now() - chatStarted, message: `请求失败:${errorText(err)}` };
    }
  }

  /** 调渠道的模型列表接口(GET /v1/models);返回状态码和模型名 */
  private async probeModelList(channel: CAiChannelRow, apiKey: string): Promise<{ status: number; ids: string[]; authFailed: boolean; detail: string }> {
    const base = channel.baseUrl.replace(/\/+$/, "");
    // aicloud、minimax 的接口地址带 /v1(或 /v3),列表在网关根下的 /v1/models;anthropic 协议的地址是根,列表在 /v1/models
    const root = base.replace(/\/v\d+$/, "");
    const headers: Record<string, string> =
      channel.protocol === "anthropic"
        ? { "x-api-key": apiKey, "anthropic-version": "2023-06-01" }
        : { Authorization: `Bearer ${apiKey}` };
    const res = await fetch(`${root}/v1/models`, { headers, signal: AbortSignal.timeout(TEST_TIMEOUT_MS) });
    const text = await res.text();
    let ids: string[] = [];
    let authFailed = false;
    let detail = "";
    try {
      const body = JSON.parse(text) as { data?: Array<{ id?: string }>; base_resp?: { status_code?: number; status_msg?: string }; error?: { message?: string } | string };
      ids = (body.data ?? []).map((m) => m.id ?? "").filter(Boolean);
      // MiniMax 鉴权失败时 HTTP 200 + base_resp 1004 / 2049
      const code = body.base_resp?.status_code;
      if (code === 1004 || code === 2049) authFailed = true;
      if (code) detail = body.base_resp?.status_msg ?? "";
      else if (typeof body.error === "string") detail = body.error;
      else if (body.error?.message) detail = body.error.message;
    } catch {
      detail = res.ok ? "" : text.slice(0, 120);
    }
    return { status: res.status, ids, authFailed, detail: detail.slice(0, 160) };
  }

  // ---------- 模型 ----------

  async listModels(): Promise<{ items: AiModelInfo[] }> {
    const [rows, routes, defaults, used, control] = await Promise.all([
      db
        .select({ model: cAiModels, channel: cAiChannels })
        .from(cAiModels)
        .innerJoin(cAiChannels, eq(cAiChannels.id, cAiModels.channelId))
        .orderBy(asc(cAiModels.modality), asc(cAiModels.sort), asc(cAiModels.createdAt)),
      db.select({ skill: cAiSkillModels.skill, modelKey: cAiSkillModels.modelKey }).from(cAiSkillModels).orderBy(asc(cAiSkillModels.skill)),
      db.select({ skill: cAiSkillSettings.skill, modelKey: cAiSkillSettings.defaultModel }).from(cAiSkillSettings).where(isNotNull(cAiSkillSettings.defaultModel)),
      db.selectDistinct({ modelKey: cGenerationExecutions.modelKey }).from(cGenerationExecutions).where(isNotNull(cGenerationExecutions.modelKey)),
      readControl(db),
    ]);
    const skills = new Map<string, string[]>();
    for (const r of routes) skills.set(r.modelKey, [...(skills.get(r.modelKey) ?? []), r.skill]);
    const defaultFor = new Map<string, string[]>();
    for (const r of defaults) if (r.modelKey) defaultFor.set(r.modelKey, [...(defaultFor.get(r.modelKey) ?? []), r.skill]);
    const usedSet = new Set(used.map((r) => r.modelKey));
    return {
      items: rows.map(({ model, channel }) =>
        this.modelInfo(model, channel, { skills: skills.get(model.key) ?? [], defaultFor: defaultFor.get(model.key) ?? [] }, usedSet.has(model.key), control),
      ),
    };
  }

  private modelInfo(m: CAiModelRow, c: CAiChannelRow, membership: { skills: string[]; defaultFor: string[] }, used: boolean, control: CAiControlRow): AiModelInfo {
    const sale = m.sale.length ? m.sale : saleOf(m, c.currency, control);
    const ratio = saleRatioPermille(m, c.currency, control, sale);
    return {
      key: m.key,
      name: m.name,
      modality: m.modality,
      channelId: c.id,
      channelName: c.name,
      protocol: c.protocol,
      upstream: m.upstream,
      cost: m.cost,
      costVersion: m.costVersion,
      currency: c.currency,
      scope: m.scope,
      note: m.note,
      sort: m.sort,
      usable: m.scope !== "offline" && c.enabled && !channelCooling(c),
      tiers: modelTiers(c.protocol, m.modality, m.upstream),
      known: modelKnown(c.protocol, m.modality, m.upstream),
      skills: membership.skills,
      defaultFor: membership.defaultFor,
      used,
      createdAt: m.createdAt.toISOString(),
      priceMode: m.priceMode,
      priceCoefficientPermille: m.priceCoefficientPermille,
      sale,
      saleVersion: m.saleVersion,
      discountPermille: m.discountPermille,
      discountUntil: m.discountUntil?.toISOString() ?? null,
      ratioPermille: ratio,
      // 售价倍率乘模型折扣低于 1:这个模型折后卖得比成本便宜(额度池和套餐的折扣再另算)
      belowCost: ratio !== null && ratio * modelDiscount(m) < 1_000_000,
      contextWindow: m.contextWindow,
      compactThreshold: m.compactThreshold,
      autoContextWindow: autoContextWindow(c.protocol, m.upstream),
    };
  }

  private async modelOr404(key: string): Promise<{ model: CAiModelRow; channel: CAiChannelRow }> {
    const [row] = await db
      .select({ model: cAiModels, channel: cAiChannels })
      .from(cAiModels)
      .innerJoin(cAiChannels, eq(cAiChannels.id, cAiModels.channelId))
      .where(eq(cAiModels.key, key));
    if (!row) throw new NotFoundException("模型不存在");
    return row;
  }

  /** 价目合规并规整;不合规 400 */
  private checkedCost(modality: PriceModality, cost: PriceTable): { cost: PriceTable; costVersion: string } {
    const problem = checkPriceTable(modality, cost);
    if (problem) throw new BadRequestException(problem);
    const normalized = normalizePriceTable(cost);
    return { cost: normalized, costVersion: priceVersion(normalized) };
  }

  /** 开放给创作者的前提:创作端有地方选(文本、图片、视频),能力表认识 */
  private checkScope(scope: AiModelScope, protocol: string, modality: PriceModality, upstream: string) {
    if (scope !== "creator") return;
    if (modality !== "chat" && modality !== "image" && modality !== "video") {
      throw new BadRequestException(`${MODALITY_NAME[modality]}模型在创作端没有地方选,只能「仅限技能内部」`);
    }
    if (protocol !== CREATOR_LOCAL && !modelKnown(protocol, modality, upstream)) {
      throw new BadRequestException(`能力表还不认识「${upstream}」(${protocol} 协议),不能开放给创作者;先适配再开放`);
    }
  }

  /** 上下文长度和压缩阈值(ADR-093):只有文本模型有;填了阈值就按生效的上下文长度查配不配得上 */
  private checkContext(protocol: string, m: { modality: PriceModality; upstream: string; contextWindow: number | null; compactThreshold: number | null }) {
    if (m.contextWindow === null && m.compactThreshold === null) return;
    if (m.modality !== "chat") throw new BadRequestException("只有文本模型能填上下文长度和压缩阈值");
    const problem = m.compactThreshold !== null ? compactThresholdProblem(m.compactThreshold, contextLimitsOf(m, protocol).contextWindow) : null;
    if (problem) throw new BadRequestException(problem);
  }

  private conflictMessage(constraint: string, key: string, upstream: string): string {
    return constraint.includes("upstream") ? `这个渠道上已经登记过「${upstream}」` : `标识「${key}」已经有了,换一个`;
  }

  private async nextSort(modality: PriceModality): Promise<number> {
    const [row] = await db.select({ max: sql<number | null>`max(${cAiModels.sort})` }).from(cAiModels).where(eq(cAiModels.modality, modality));
    return Number(row?.max ?? 0) + 10;
  }

  async createModel(input: AiModelCreateInput): Promise<{ key: string }> {
    const channel = await this.channelOr404(input.channelId);
    if (channel.protocol === CREATOR_LOCAL) throw new BadRequestException(LOCAL_MODELS_FIXED);
    if (input.modality === "chat" && !supportsChat(channel.protocol)) {
      throw new BadRequestException(`「${channel.protocol}」协议的渠道还不能跑文本模型`);
    }
    const scope = input.scope ?? "internal";
    this.checkScope(scope, channel.protocol, input.modality, input.upstream);
    const context = { contextWindow: input.contextWindow ?? null, compactThreshold: input.compactThreshold ?? null };
    this.checkContext(channel.protocol, { modality: input.modality, upstream: input.upstream.trim(), ...context });
    const priced = this.checkedCost(input.modality, input.cost);
    try {
      await db.insert(cAiModels).values({
        key: input.key,
        name: input.name.trim(),
        modality: input.modality,
        channelId: channel.id,
        upstream: input.upstream.trim(),
        ...priced,
        scope,
        note: input.note?.trim() || null,
        ...context,
        sort: await this.nextSort(input.modality),
      });
    } catch (error) {
      const constraint = uniqueViolation(error);
      if (constraint != null) throw new ConflictException(this.conflictMessage(constraint, input.key, input.upstream));
      throw error;
    }
    await this.reprice([input.key]);
    return { key: input.key };
  }

  /** 改价对之后受理的调用生效(已受理的按冻结的价目结算);下线前要先给用它做默认模型的技能换默认模型 */
  async updateModel(key: string, input: AiModelUpdateInput, actorId: string | null = null): Promise<{ ok: true }> {
    const { model, channel } = await this.modelOr404(key);
    if (channel.protocol === CREATOR_LOCAL) {
      const priceFields = ["cost", "priceMode", "priceCoefficientPermille", "sale", "discountPermille", "discountUntil"] as const;
      if (priceFields.some((k) => input[k] !== undefined)) throw new BadRequestException("「我的 Codex」用的是创作者自己的 ChatGPT 套餐,不扣点数,价格固定为 0");
    }
    if (input.scope !== undefined && input.scope !== model.scope) {
      this.checkScope(input.scope, channel.protocol, model.modality, model.upstream);
      if (input.scope === "offline") await this.assertNotDefault(key);
    }
    const context = {
      contextWindow: input.contextWindow !== undefined ? input.contextWindow : model.contextWindow,
      compactThreshold: input.compactThreshold !== undefined ? input.compactThreshold : model.compactThreshold,
    };
    if (input.contextWindow !== undefined || input.compactThreshold !== undefined) {
      this.checkContext(channel.protocol, { modality: model.modality, upstream: model.upstream, ...context });
    }
    const priced = input.cost !== undefined ? this.checkedCost(model.modality, input.cost) : null;
    const mode = input.priceMode ?? model.priceMode;
    let sale: PriceTable | undefined;
    if (input.sale !== undefined) {
      if (mode !== "manual") throw new BadRequestException("按系数定价时售价跟着成本算,不能手填;先改成手填");
      const problem = checkPriceTable(model.modality, input.sale);
      if (problem) throw new BadRequestException(`售价:${problem}`);
      sale = normalizePriceTable(input.sale);
    } else if (input.priceMode === "manual" && model.priceMode !== "manual" && !model.sale.length) {
      throw new BadRequestException("改成手填时要给出售价");
    }
    await db
      .update(cAiModels)
      .set({
        ...(input.name !== undefined ? { name: input.name.trim() } : {}),
        ...(priced ?? {}),
        ...(input.priceMode !== undefined ? { priceMode: input.priceMode } : {}),
        ...(input.priceCoefficientPermille !== undefined ? { priceCoefficientPermille: input.priceCoefficientPermille } : {}),
        ...(sale ? { sale } : {}),
        ...(input.discountPermille !== undefined ? { discountPermille: input.discountPermille } : {}),
        ...(input.discountUntil !== undefined ? { discountUntil: input.discountUntil ? new Date(input.discountUntil) : null } : {}),
        ...(input.scope !== undefined ? { scope: input.scope } : {}),
        ...(input.note !== undefined ? { note: input.note?.trim() || null } : {}),
        ...(input.sort !== undefined ? { sort: input.sort } : {}),
        ...context,
        updatedAt: new Date(),
      })
      .where(eq(cAiModels.key, key));
    // 成本、定法、系数、手填价变了:出一版新售价(之后受理的调用按它;已受理的按冻结的那一版)
    if (priced || sale || input.priceMode !== undefined || input.priceCoefficientPermille !== undefined) await this.reprice([key], actorId);
    return { ok: true };
  }

  /** 售价版本(新的在前) */
  async modelPrices(key: string): Promise<{ items: AiPriceVersion[] }> {
    await this.modelOr404(key);
    const rows = await db
      .select({ price: cAiPrices, nickname: users.nickname, username: users.username })
      .from(cAiPrices)
      .leftJoin(users, eq(users.id, cAiPrices.createdBy))
      .where(eq(cAiPrices.modelKey, key))
      .orderBy(desc(cAiPrices.createdAt))
      .limit(50);
    return {
      items: rows.map(({ price, nickname, username }) => ({
        version: price.version,
        mode: price.mode,
        coefficientPermille: price.coefficientPermille,
        usdRatePermille: price.usdRatePermille,
        table: price.table,
        createdAt: price.createdAt.toISOString(),
        createdBy: nickname || username || null,
      })),
    };
  }

  /** 技能的默认模型不能下线(ADR-083):先在技能页换默认;只在模型顺序里的可以下线,调用时跳过 */
  private async assertNotDefault(key: string) {
    const rows = await db.select({ skill: cAiSkillSettings.skill }).from(cAiSkillSettings).where(eq(cAiSkillSettings.defaultModel, key));
    if (rows.length) {
      throw new BadRequestException(`技能「${rows.map((r) => skillLabel(r.skill)).join("」「")}」用它做默认模型,先在技能页换默认模型再下线`);
    }
  }

  /** 删模型前要先从所有技能的模型顺序里拿掉 */
  private async assertInNoSkill(key: string) {
    const rows = await db.select({ skill: cAiSkillModels.skill }).from(cAiSkillModels).where(eq(cAiSkillModels.modelKey, key));
    if (rows.length) {
      throw new BadRequestException(`技能「${rows.map((r) => skillLabel(r.skill)).join("」「")}」的模型顺序里有它,先在技能页拿掉再删除`);
    }
  }

  /** 复制到其他渠道:同一个上游模型、同样的成本价和说明,登记成新模型,从「仅限技能内部」开始 */
  async copyModel(key: string, input: AiModelCopyInput): Promise<{ key: string }> {
    const { model, channel } = await this.modelOr404(key);
    const target = await this.channelOr404(input.channelId);
    if (target.id === channel.id) throw new BadRequestException("要复制到另一个渠道");
    if (target.protocol === CREATOR_LOCAL || channel.protocol === CREATOR_LOCAL) throw new BadRequestException(LOCAL_MODELS_FIXED);
    if (target.protocol !== channel.protocol) {
      throw new BadRequestException(`目标渠道是「${target.protocol}」协议,和原渠道(${channel.protocol})不同,上游模型名不一定通用;请在目标渠道上新增模型`);
    }
    if (target.currency !== channel.currency) {
      throw new BadRequestException(`目标渠道按 ${target.currency} 结算,原渠道按 ${channel.currency},成本价不能照搬;请在目标渠道上新增模型`);
    }
    try {
      await db.insert(cAiModels).values({
        key: input.key,
        name: input.name.trim(),
        modality: model.modality,
        channelId: target.id,
        upstream: model.upstream,
        cost: model.cost,
        costVersion: model.costVersion,
        priceMode: model.priceMode,
        priceCoefficientPermille: model.priceCoefficientPermille,
        sale: model.priceMode === "manual" ? model.sale : [],
        discountPermille: model.discountPermille,
        discountUntil: model.discountUntil,
        scope: "internal",
        note: model.note,
        contextWindow: model.contextWindow,
        compactThreshold: model.compactThreshold,
        sort: model.sort + 1,
      });
    } catch (error) {
      const constraint = uniqueViolation(error);
      if (constraint != null) throw new ConflictException(this.conflictMessage(constraint, input.key, model.upstream));
      throw error;
    }
    await this.reprice([input.key]);
    return { key: input.key };
  }

  /** 只有从没用过、没有技能指向它的能删;用过的下线 */
  async deleteModel(key: string): Promise<{ ok: true }> {
    const { channel } = await this.modelOr404(key);
    if (channel.protocol === CREATOR_LOCAL) throw new BadRequestException("「我的 Codex」的两个模型是平台内置的,不能删;不想开放可以下线或停用「创作者本机」渠道");
    await this.assertInNoSkill(key);
    const used = await db.select({ id: cGenerationExecutions.id }).from(cGenerationExecutions).where(eq(cGenerationExecutions.modelKey, key)).limit(1);
    if (used.length) throw new BadRequestException("这个模型已经有调用记录,不能删,可以下线");
    try {
      await db.delete(cAiModels).where(eq(cAiModels.key, key));
    } catch (error) {
      if (foreignKeyViolation(error)) throw new BadRequestException("这个模型已经被引用,不能删,可以下线");
      throw error;
    }
    return { ok: true };
  }
}

function errorText(err: unknown): string {
  if (err instanceof Error) {
    const cause = (err as { cause?: { code?: string; message?: string } }).cause;
    if (err.name === "TimeoutError") return `超时(${TEST_TIMEOUT_MS / 1000} 秒没有响应)`;
    return (cause?.code ? `${err.message}(${cause.code})` : err.message).slice(0, 200);
  }
  return String(err).slice(0, 200);
}

/**
 * 计费改造第一期的内容迁移步骤(ADR-082):渠道与模型搬到 c_ai_channels / c_ai_models,作品里的模型选择改存模型标识。
 *
 * 在「2026-12-billing-layers」里运行(billing-layers.ts),调用方开的一个事务里;只读试转(write=false)用同一套函数
 * 在内存里转换并校验,不写库、不删旧表。读旧数据时用这里写明的表名和列名,不经过表定义。
 *  1. 配置:启用的渠道一个对一个搬过去(id 不变);渠道搬了、价格配齐了的模型搬过去,起一个稳定的标识。
 *     停用渠道下的模型、没配价的模型不搬(作品里选了它们的,选择去掉,跟着默认走)。停用的模型搬成「下线」。
 *  2. 路由:模型 id 换成标识;指向没搬的模型的路由删掉(那个技能回到「没配模型」,后台补上)。
 *     路由随后由第二期的技能设置步骤(skill-settings.ts)搬进 c_ai_skill_settings,和 c_llm_skills 一起删掉。
 *  3. 调用记录(c_generation_executions):渠道 id、模型标识换成新列,冻结的上下文和预占里的价格换成新形状,
 *     任务输入里创作者选的模型 id 换成标识。
 *  4. 作品:分镜画布板(拍上的 gen、AI 图片节点)、恢复点、源快照里的画布板和资产溯源,生成任务的溯源,
 *     作品生成默认,都从模型 id 改为标识。
 *  5. 删掉旧列和 c_llm_models、c_llm_providers(旧版本的语句放到转过的库上直接被数据库拒绝)。
 */
import { checkPriceTable, type PriceModality, type PriceTable } from "@actiwave/db/price";
import { priceVersion } from "@actiwave/db/ai";
import { imageCapabilitiesOf, videoCapabilitiesOf, videoModelLabel } from "@actiwave/generation";
import { parseShotDoc } from "@actiwave/canvas-model";
import type { MigrationTx, StepReport } from "./storyboard-rework";

/** 生产上已知的几行起什么标识(渠道名/上游模型名 → 标识);没写在这里的按 keyBase 的规则起,上线前把试转结果给 Cynthia 过目后补 */
export const KEY_OVERRIDES: Readonly<Record<string, string>> = {};

/** 渠道协议 → 供应商的显示名(搬过去之后在后台可以改) */
const VENDOR_OF: Readonly<Record<string, string>> = { minimax: "MiniMax", anthropic: "Anthropic", aicloud: "京东云 AICloud", mock: "测试" };

export interface LegacyProvider { id: string; name: string; type: string; base_url: string; api_key_enc: string; enabled: boolean; created_at: string }
export interface LegacyModel {
  id: string; provider_id: string; model: string; modality: PriceModality; enabled: boolean;
  price_prompt_milli: number | null; price_completion_milli: number | null; price_per_image_milli: number | null;
  price_per_call_milli: number | null; price_video_6_milli: number | null; price_video_10_milli: number | null;
  video_pricing: { unit?: unknown; rates?: unknown } | null; creator_selectable: boolean; creator_note: string | null; created_at: string;
}

/** 毫元 → 微元 */
const micro = (milli: number) => milli * 1000;

/**
 * 旧的价格字段 → 统一价目表(成本价,人民币微元)。配不齐(按这个模态算不了钱)返回 null。
 * 旧单位:文本毫元/千 token,图片毫元/张,视频按分辨率的毫元/秒或毫元/百万 token、6/10 秒两档毫元/条、按次毫元,
 * 配音毫元/千字符(ADR-058,存在 price_prompt_milli)或按次。
 */
export function legacyCostTable(m: Pick<LegacyModel, "modality" | "price_prompt_milli" | "price_completion_milli" | "price_per_image_milli"
  | "price_per_call_milli" | "price_video_6_milli" | "price_video_10_milli" | "video_pricing">): PriceTable | null {
  const table: PriceTable = [];
  switch (m.modality) {
    case "chat":
      if (m.price_prompt_milli == null || m.price_completion_milli == null) return null;
      // 毫元/千 token × 1000 = 毫元/百万 token,再 × 1000 = 微元/百万 token
      table.push({ unit: "input_mtok", price: micro(m.price_prompt_milli * 1000) }, { unit: "output_mtok", price: micro(m.price_completion_milli * 1000) });
      break;
    case "embedding":
      if (m.price_prompt_milli == null) return null;
      table.push({ unit: "input_mtok", price: micro(m.price_prompt_milli * 1000) });
      break;
    case "image":
      if (m.price_per_image_milli == null) return null;
      table.push({ unit: "image", price: micro(m.price_per_image_milli) });
      break;
    case "audio":
      if (m.price_prompt_milli != null) table.push({ unit: "kchar", price: micro(m.price_prompt_milli) });
      else if (m.price_per_call_milli != null) table.push({ unit: "call", price: micro(m.price_per_call_milli) });
      else return null;
      break;
    case "video": {
      const vp = m.video_pricing;
      const rates = vp && vp.rates && typeof vp.rates === "object" ? Object.entries(vp.rates as Record<string, unknown>) : [];
      if (vp && rates.length && (vp.unit === "second" || vp.unit === "mtoken")) {
        const tiers = Object.fromEntries(rates.map(([k, v]) => [k, micro(Number(v))]));
        table.push({ unit: vp.unit === "second" ? "second" : "video_mtok", tiers });
      } else if (m.price_video_6_milli != null || m.price_video_10_milli != null) {
        table.push({ unit: "clip", tiers: Object.fromEntries([
          ...(m.price_video_6_milli != null ? [["6s", micro(m.price_video_6_milli)]] : []),
          ...(m.price_video_10_milli != null ? [["10s", micro(m.price_video_10_milli)]] : []),
        ]) });
      } else if (m.price_per_call_milli != null) {
        // 统一按次价:按条计价、所有时长同一价(能力表声明的时长都列出来;认不出时长的按 6 秒、10 秒两档)
        table.push({ unit: "clip", tiers: { "6s": micro(m.price_per_call_milli), "10s": micro(m.price_per_call_milli) } });
      } else return null;
      break;
    }
  }
  return checkPriceTable(m.modality, table) === null ? table : null;
}

/** 起标识用的片段:小写字母数字,其余换成连字符 */
export const slugPart = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");

/**
 * 给要搬的模型起标识:默认就是上游模型名(MiniMax-H3 → minimax-h3);同一个上游模型在几个渠道上都有时,
 * 每个都加渠道名(minimax-h3-jdo);再撞就加序号。KEY_OVERRIDES 里写了的用它。
 */
export function planModelKeys(rows: Array<{ id: string; upstream: string; channelName: string }>): Map<string, string> {
  const byUpstream = new Map<string, number>();
  for (const r of rows) byUpstream.set(slugPart(r.upstream), (byUpstream.get(slugPart(r.upstream)) ?? 0) + 1);
  const used = new Set<string>(Object.values(KEY_OVERRIDES));
  const keys = new Map<string, string>();
  for (const r of rows) {
    const override = KEY_OVERRIDES[`${r.channelName}/${r.upstream}`];
    if (override) {
      keys.set(r.id, override);
      continue;
    }
    const up = slugPart(r.upstream) || "model";
    let base = (byUpstream.get(up) ?? 0) > 1 ? `${up}-${slugPart(r.channelName) || "channel"}` : up;
    base = base.slice(0, 60).replace(/-+$/, "");
    let key = base;
    for (let n = 2; used.has(key); n++) key = `${base}-${n}`;
    used.add(key);
    keys.set(r.id, key);
  }
  return keys;
}

/** 模型的显示名:视频按能力表的简称(Seedance 2.5),其余用上游模型名 */
const displayName = (modality: string, upstream: string) => (modality === "video" ? videoModelLabel(upstream) : upstream);

/** 开放范围:停用 → 下线;视频、图片能力表认识的 → 创作者可选;文本开了「创作者可选」的 → 创作者可选;其余只给技能内部用 */
export function legacyScope(m: Pick<LegacyModel, "modality" | "enabled" | "creator_selectable" | "model">, protocol: string): "creator" | "internal" | "offline" {
  if (!m.enabled) return "offline";
  if (m.modality === "video") return videoCapabilitiesOf(protocol, m.model) ? "creator" : "internal";
  if (m.modality === "image") return imageCapabilitiesOf(protocol, m.model) ? "creator" : "internal";
  if (m.modality === "chat") return m.creator_selectable ? "creator" : "internal";
  return "internal";
}

/**
 * 旧形状的冻结上下文(调用记录、预占里的价格)→ 新形状。旧上下文带 providerType、model 和散开的价格字段;
 * 价目按记录上的模型模态转,模型已经不在时按字段猜(有输出价是文本,有视频价是视频,只有输入价是配音,有每张价是图片)。
 */
export function convertLegacyContext(
  ctx: Record<string, unknown>,
  ids: { channelId: string | null; modelKey: string | null; modality?: PriceModality },
): Record<string, unknown> {
  if (typeof ctx.protocol === "string") return ctx;
  const num = (k: string) => (typeof ctx[k] === "number" ? (ctx[k] as number) : null);
  const modality: PriceModality = ids.modality
    ?? ("priceCompletionMilli" in ctx ? "chat"
      : ctx.videoPricing || num("priceVideo6Milli") != null || num("priceVideo10Milli") != null ? "video"
        : "pricePromptMilli" in ctx ? "audio"
          : num("pricePerImageMilli") != null ? "image" : "video");
  const cost = legacyCostTable({
    modality, price_prompt_milli: num("pricePromptMilli"), price_completion_milli: num("priceCompletionMilli"),
    price_per_image_milli: num("pricePerImageMilli"), price_per_call_milli: num("pricePerCallMilli"),
    price_video_6_milli: num("priceVideo6Milli"), price_video_10_milli: num("priceVideo10Milli"),
    video_pricing: (ctx.videoPricing as LegacyModel["video_pricing"]) ?? null,
  }) ?? [];
  return {
    protocol: String(ctx.providerType ?? ""),
    baseUrl: String(ctx.baseUrl ?? ""),
    upstream: String(ctx.model ?? ""),
    modelKey: ids.modelKey ?? "",
    channelId: ids.channelId ?? "",
    currency: "CNY",
    cost,
    costVersion: priceVersion(cost),
  };
}

/**
 * 对象上的 modelId(任务输入、溯源、画布板节点)换成 modelKey;认不出(模型没搬)的去掉。没有 modelId 的原样返回同一个对象。
 */
export function swapModelId(o: Record<string, unknown>, keyOf: ReadonlyMap<string, string>): { value: Record<string, unknown>; mapped: number; dropped: number } {
  if (!("modelId" in o)) return { value: o, mapped: 0, dropped: 0 };
  const { modelId, ...rest } = o;
  const key = typeof modelId === "string" ? keyOf.get(modelId) : undefined;
  return key ? { value: { ...rest, modelKey: key }, mapped: 1, dropped: 0 } : { value: rest, mapped: 0, dropped: 1 };
}

/**
 * 画布板里的模型选择:AI 图片节点的 modelId、拍上 gen.modelId 换成 modelKey。节点上认不出(模型没搬)的去掉,
 * 拍上认不出的整条 gen 去掉。不改入参;没有要改的原样返回同一个对象。
 */
export function rewriteBoardModels(board: unknown, keyOf: ReadonlyMap<string, string>): { board: unknown; mapped: number; dropped: number } {
  let mapped = 0, dropped = 0;
  if (!board || typeof board !== "object") return { board, mapped, dropped };
  const b = board as { nodes?: unknown; beats?: unknown };
  const swap = (o: Record<string, unknown>): Record<string, unknown> => {
    const r = swapModelId(o, keyOf);
    mapped += r.mapped;
    dropped += r.dropped;
    return r.value;
  };
  const nodes = Array.isArray(b.nodes) ? b.nodes.map((n) => (n && typeof n === "object" ? swap(n as Record<string, unknown>) : n)) : b.nodes;
  // 拍上选的模型没搬:整条 gen 去掉(分辨率是跟着那个模型选的);只剩拍 id 的条目一起去掉
  const beats = Array.isArray(b.beats)
    ? b.beats.flatMap((e) => {
      if (!e || typeof e !== "object") return [e];
      const entry = e as Record<string, unknown>;
      if (!entry.gen || typeof entry.gen !== "object") return [entry];
      const r = swapModelId(entry.gen as Record<string, unknown>, keyOf);
      mapped += r.mapped;
      dropped += r.dropped;
      if (r.value === entry.gen) return [entry];
      const { gen: _gen, ...rest } = entry;
      if (r.mapped) return [{ ...rest, gen: r.value }];
      return Object.keys(rest).length > 1 ? [rest] : [];
    })
    : b.beats;
  if (!mapped && !dropped) return { board, mapped, dropped };
  return { board: { ...b, nodes, beats }, mapped, dropped };
}

/** 作品生成默认:videoModelId / promptModelId → videoModelKey / promptModelKey(认不出的去掉) */
export function rewriteGenDefaults(raw: unknown, keyOf: ReadonlyMap<string, string>): { value: unknown; changed: boolean; dropped: number } {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return { value: raw, changed: false, dropped: 0 };
  const o = { ...(raw as Record<string, unknown>) };
  let changed = false, dropped = 0;
  for (const [from, to] of [["videoModelId", "videoModelKey"], ["promptModelId", "promptModelKey"]] as const) {
    if (!(from in o)) continue;
    const key = typeof o[from] === "string" ? keyOf.get(o[from] as string) : undefined;
    delete o[from];
    if (key) o[to] = key;
    else dropped++;
    changed = true;
  }
  return { value: changed ? o : raw, changed, dropped };
}

const bump = (counts: Record<string, number>, rule: string, n = 1) => {
  counts[rule] = (counts[rule] ?? 0) + n;
};
const parseJson = (text: string | null): unknown => (text === null ? null : JSON.parse(text));
const jsonText = (value: unknown): string => JSON.stringify(value);

export async function tableExists(tx: MigrationTx, name: string): Promise<boolean> {
  const [row] = await tx<{ present: boolean }[]>`select to_regclass(${`public.${name}`}) is not null as present`;
  return Boolean(row?.present);
}
export async function columnExists(tx: MigrationTx, table: string, column: string): Promise<boolean> {
  const rows = await tx`select 1 from information_schema.columns where table_schema = 'public' and table_name = ${table} and column_name = ${column}`;
  return rows.length > 0;
}

/** 搬配置的结果(试转输出给人过目) */
export interface ModelPlan {
  channels: Array<{ id: string; name: string; protocol: string; models: number }>;
  models: Array<{ id: string; key: string; name: string; channel: string; upstream: string; modality: string; scope: string; cost: PriceTable }>;
  skipped: Array<{ channel: string; upstream: string; why: string }>;
}

/** 搬过去的模型(给第二期的技能设置步骤用;只读试转时新表还是空的,技能设置照这份排) */
export interface MovedModel { key: string; modality: string; scope: string; protocol: string; upstream: string; channelEnabled: boolean }

export async function migrateAiModels(tx: MigrationTx, opts: { write: boolean }):
  Promise<StepReport & { notes: string[]; keyOf: ReadonlyMap<string, string>; moved?: MovedModel[] }> {
  const counts: Record<string, number> = {};
  const failures: string[] = [];
  const notes: string[] = [];
  const legacy = await tableExists(tx, "c_llm_providers");
  const keyOf = new Map<string, string>();
  const modalityOf = new Map<string, PriceModality>();
  const movedChannels = new Set<string>();
  let moved: MovedModel[] | undefined;

  // 1. 配置
  if (legacy) {
    const providers = await tx<LegacyProvider[]>`
      select id, name, type, base_url, api_key_enc, enabled, created_at::text as created_at from c_llm_providers order by created_at, id`;
    const models = await tx<LegacyModel[]>`
      select id, provider_id, model, modality::text as modality, enabled, price_prompt_milli, price_completion_milli, price_per_image_milli,
        price_per_call_milli, price_video_6_milli, price_video_10_milli, video_pricing::text as video_pricing,
        creator_selectable, creator_note, created_at::text as created_at
      from c_llm_models order by created_at, id`;
    for (const m of models) {
      m.video_pricing = parseJson(m.video_pricing as unknown as string | null) as LegacyModel["video_pricing"];
      modalityOf.set(m.id, m.modality);
    }
    const providerOf = new Map(providers.map((p) => [p.id, p]));
    bump(counts, "旧渠道总数", providers.length);
    bump(counts, "旧模型总数", models.length);
    const plan: ModelPlan = { channels: [], models: [], skipped: [] };
    const keep: Array<{ m: LegacyModel; p: LegacyProvider; cost: PriceTable }> = [];
    for (const p of providers) if (p.enabled) movedChannels.add(p.id);
    for (const m of models) {
      const p = providerOf.get(m.provider_id)!;
      if (!movedChannels.has(p.id)) {
        plan.skipped.push({ channel: p.name, upstream: m.model, why: "渠道已停用" });
        continue;
      }
      const cost = legacyCostTable(m);
      if (!cost) {
        plan.skipped.push({ channel: p.name, upstream: m.model, why: "没配齐价格" });
        continue;
      }
      keep.push({ m, p, cost });
    }
    const keys = planModelKeys(keep.map(({ m, p }) => ({ id: m.id, upstream: m.model, channelName: p.name })));
    for (const [id, key] of keys) keyOf.set(id, key);
    for (const p of providers) {
      if (!movedChannels.has(p.id)) continue;
      plan.channels.push({ id: p.id, name: p.name, protocol: p.type, models: keep.filter((k) => k.p.id === p.id).length });
    }
    moved = keep.map(({ m, p }) => ({ key: keys.get(m.id)!, modality: m.modality, scope: legacyScope(m, p.type), protocol: p.type, upstream: m.model, channelEnabled: true }));
    keep.forEach(({ m, p, cost }) => plan.models.push({
      id: m.id, key: keys.get(m.id)!, name: displayName(m.modality, m.model), channel: p.name, upstream: m.model,
      modality: m.modality, scope: legacyScope(m, p.type), cost,
    }));
    bump(counts, "渠道:搬过去", plan.channels.length);
    bump(counts, "渠道:停用的不搬", providers.length - plan.channels.length);
    bump(counts, "模型:搬过去", plan.models.length);
    bump(counts, "模型:不搬(渠道停用或没配齐价格)", plan.skipped.length);
    for (const c of plan.channels) notes.push(`渠道「${c.name}」(${c.protocol}):${c.models} 个模型`);
    for (const m of plan.models) notes.push(`模型 ${m.key} ← ${m.channel} / ${m.upstream}(${m.modality},${m.scope === "creator" ? "创作者可选" : m.scope === "internal" ? "仅限技能内部" : "下线"},显示名「${m.name}」)`);
    for (const s of plan.skipped) notes.push(`不搬:${s.channel} / ${s.upstream}(${s.why})`);

    if (opts.write) {
      for (const p of providers) {
        if (!movedChannels.has(p.id)) continue;
        await tx`insert into c_ai_channels (id, name, vendor, protocol, base_url, api_key_enc, currency, enabled, created_at, updated_at)
          values (${p.id}, ${p.name}, ${VENDOR_OF[p.type] ?? p.type}, ${p.type}, ${p.base_url}, ${p.api_key_enc}, 'CNY', true, ${p.created_at}::timestamptz, now())`;
      }
      let sort = 0;
      for (const { m, p, cost } of keep) {
        await tx`insert into c_ai_models (key, name, modality, channel_id, upstream, cost, cost_version, scope, note, sort, created_at, updated_at)
          values (${keys.get(m.id)!}, ${displayName(m.modality, m.model)}, ${m.modality}::llm_modality, ${p.id}, ${m.model},
            ${jsonText(cost)}::text::jsonb, ${priceVersion(cost)}, ${legacyScope(m, p.type)}, ${m.creator_note}, ${sort++}, ${m.created_at}::timestamptz, now())`;
      }
    }

    // 2. 路由
    if (await columnExists(tx, "c_llm_routes", "model_id")) {
      const routes = await tx<{ skill: string; model_id: string; fallback_model_id: string | null }[]>`
        select skill, model_id, fallback_model_id from c_llm_routes order by skill`;
      for (const r of routes) {
        // 备用模型取消(Cynthia 12-18 定):第二期换成技能的模型列表
        if (r.fallback_model_id) notes.push(`路由 ${r.skill} 的备用模型不再保留(原来是 ${keyOf.get(r.fallback_model_id) ?? "没搬的模型"})`);
        const key = keyOf.get(r.model_id);
        if (key) bump(counts, "路由:换成模型标识");
        else {
          bump(counts, "路由:指向的模型没搬,删掉");
          notes.push(`删掉路由 ${r.skill}(它指向的模型没搬)`);
        }
        if (!opts.write) continue;
        if (key) await tx`update c_llm_routes set model_key = ${key} where skill = ${r.skill}`;
        else await tx`delete from c_llm_routes where skill = ${r.skill}`;
      }
    }

    // 3. 调用记录与预占
    if (await columnExists(tx, "c_generation_executions", "provider_id")) {
      const runs = await tx<{ id: string; provider_id: string | null; model_id: string | null; context: string | null; input: string }[]>`
        select id, provider_id, model_id, context::text as context, input::text as input from c_generation_executions order by created_at, id`;
      bump(counts, "调用记录总数", runs.length);
      for (const r of runs) {
        const channelId = r.provider_id && movedChannels.has(r.provider_id) ? r.provider_id : null;
        const modelKey = r.model_id ? keyOf.get(r.model_id) ?? null : null;
        const ctx = parseJson(r.context) as Record<string, unknown> | null;
        const nextCtx = ctx ? convertLegacyContext(ctx, { channelId: r.provider_id, modelKey, modality: r.model_id ? modalityOf.get(r.model_id) : undefined }) : null;
        const input = parseJson(r.input) as Record<string, unknown>;
        const swapped = input && typeof input === "object" ? swapModelId(input, keyOf) : { value: input, mapped: 0, dropped: 0 };
        const nextInput = swapped.value;
        if (swapped.mapped) bump(counts, "调用记录:任务输入里选的模型换成标识");
        if (swapped.dropped) bump(counts, "调用记录:任务输入里选的模型没搬,去掉");
        if (r.provider_id && !channelId) bump(counts, "调用记录:渠道没搬(停用),渠道留空");
        if (r.model_id && !modelKey) bump(counts, "调用记录:模型没搬,模型留空");
        if (ctx) bump(counts, "调用记录:冻结的上下文换成新形状");
        if (opts.write) {
          await tx`update c_generation_executions set channel_id = ${channelId}, model_key = ${modelKey},
            context = ${nextCtx ? jsonText(nextCtx) : null}::text::jsonb, input = ${jsonText(nextInput)}::text::jsonb where id = ${r.id}`;
        }
      }
      const reservations = await tx<{ operation_id: string; pricing: string | null; provider_id: string | null; model_id: string | null }[]>`
        select r.operation_id, r.pricing::text as pricing, e.provider_id, e.model_id
        from c_budget_reservations r left join c_generation_executions e on e.id = r.operation_id where r.pricing is not null`;
      for (const r of reservations) {
        const pricing = parseJson(r.pricing) as Record<string, unknown>;
        if (typeof pricing.protocol === "string") continue;
        const next = convertLegacyContext(pricing, { channelId: r.provider_id, modelKey: r.model_id ? keyOf.get(r.model_id) ?? null : null,
          modality: r.model_id ? modalityOf.get(r.model_id) : undefined });
        bump(counts, "预占:价格换成新形状");
        if (opts.write) await tx`update c_budget_reservations set pricing = ${jsonText(next)}::text::jsonb where operation_id = ${r.operation_id}`;
      }
    }
  }

  // 4. 作品(旧表不在时也走一遍:全新的库没有作品,开发库里有残留的 modelId 一样去掉)
  const shots = await tx<{ id: string; project_id: string; slug: string; board: string }[]>`select id, project_id, slug, board::text as board from c_shots order by id`;
  for (const s of shots) {
    const r = rewriteBoardModels(parseJson(s.board), keyOf);
    if (r.mapped) bump(counts, "分镜画布板:模型换成标识", r.mapped);
    if (r.dropped) bump(counts, "分镜画布板:选的模型没搬,去掉", r.dropped);
    if ((r.mapped || r.dropped) && opts.write) await tx`update c_shots set board = ${jsonText(r.board)}::text::jsonb, revision = revision + 1 where id = ${s.id}`;
  }
  const points = await tx<{ id: string; board: string }[]>`select id, board::text as board from c_shot_restore_points order by id`;
  for (const p of points) {
    const r = rewriteBoardModels(parseJson(p.board), keyOf);
    if (r.mapped || r.dropped) bump(counts, "恢复点:画布板里的模型改了", r.mapped + r.dropped);
    if ((r.mapped || r.dropped) && opts.write) await tx`update c_shot_restore_points set board = ${jsonText(r.board)}::text::jsonb where id = ${p.id}`;
  }
  const versions = await tx<{ id: string; source_snapshot: string }[]>`
    select id, source_snapshot::text as source_snapshot from c_project_versions where source_snapshot is not null order by id`;
  for (const v of versions) {
    const snap = parseJson(v.source_snapshot) as { shots?: Array<Record<string, unknown>>; assets?: unknown[] } | null;
    if (!snap || !Array.isArray(snap.shots)) continue;
    let n = 0, m = 0;
    const shotsNext = snap.shots.map((s) => {
      const r = rewriteBoardModels(s.board, keyOf);
      n += r.mapped + r.dropped;
      return r.board === s.board ? s : { ...s, board: r.board };
    });
    const assetsNext = Array.isArray(snap.assets)
      ? snap.assets.map((a) => {
        const p = a && typeof a === "object" ? (a as { provenance?: unknown }).provenance : undefined;
        if (!p || typeof p !== "object") return a;
        const r = swapModelId(p as Record<string, unknown>, keyOf);
        m += r.mapped + r.dropped;
        return r.value === p ? a : { ...(a as object), provenance: r.value };
      })
      : snap.assets;
    if (!n && !m) continue;
    if (n) bump(counts, "源快照:画布板里的模型改了", n);
    if (m) bump(counts, "源快照:资产溯源里的模型改了", m);
    if (opts.write) await tx`update c_project_versions set source_snapshot = ${jsonText({ ...snap, shots: shotsNext, assets: assetsNext })}::text::jsonb where id = ${v.id}`;
  }
  // 生成任务的溯源(重试按它重新入队,要保住创作者当时选的模型)
  const assets = await tx<{ id: string; provenance: string }[]>`
    select id, provenance::text as provenance from c_assets where provenance ? 'modelId' order by id`;
  for (const a of assets) {
    const r = swapModelId(parseJson(a.provenance) as Record<string, unknown>, keyOf);
    if (r.mapped) bump(counts, "生成任务溯源:模型换成标识");
    if (r.dropped) bump(counts, "生成任务溯源:选的模型没搬,去掉");
    if (opts.write) await tx`update c_assets set provenance = ${jsonText(r.value)}::text::jsonb where id = ${a.id}`;
  }
  const projects = await tx<{ id: string; gen_defaults: string }[]>`select id, gen_defaults::text as gen_defaults from c_projects order by id`;
  for (const p of projects) {
    const r = rewriteGenDefaults(parseJson(p.gen_defaults), keyOf);
    if (!r.changed) continue;
    bump(counts, "作品生成默认:模型换成标识");
    if (r.dropped) bump(counts, "作品生成默认:选的模型没搬,去掉", r.dropped);
    if (opts.write) await tx`update c_projects set gen_defaults = ${jsonText(r.value)}::text::jsonb where id = ${p.id}`;
  }

  if (failures.length || !opts.write) return { counts, failures, notes, keyOf, moved };

  // 5. 删旧列、旧表
  if (legacy) {
    await tx`alter table c_generation_executions drop column if exists provider_id`;
    await tx`alter table c_generation_executions drop column if exists model_id`;
    // 旧路由表全空时 SQL 迁移 0051 已经删掉了(第二期,ADR-083)
    if (await tableExists(tx, "c_llm_routes")) {
      await tx`alter table c_llm_routes drop column if exists model_id`;
      await tx`alter table c_llm_routes drop column if exists fallback_model_id`;
      await tx`alter table c_llm_routes alter column model_key set not null`;
    }
    await tx`drop table c_llm_models`;
    await tx`drop table c_llm_providers`;
    bump(counts, "删掉 c_llm_models、c_llm_providers 和旧的引用列");
  }
  failures.push(...(await verifyAiModels(tx)));
  return { counts, failures, notes, keyOf, moved };
}

/** 全量校验:旧表旧列都没了,分镜和源快照读得过,作品里引用的模型标识都在(迁移收尾和测试共用) */
export async function verifyAiModels(tx: MigrationTx): Promise<string[]> {
  const failures: string[] = [];
  if (await tableExists(tx, "c_llm_providers")) failures.push("校验:c_llm_providers 还在");
  if (await tableExists(tx, "c_llm_models")) failures.push("校验:c_llm_models 还在");
  if (await columnExists(tx, "c_generation_executions", "provider_id")) failures.push("校验:c_generation_executions.provider_id 还在");
  if (await columnExists(tx, "c_llm_routes", "model_id")) failures.push("校验:c_llm_routes.model_id 还在");
  const keys = new Set((await tx<{ key: string }[]>`select key from c_ai_models`).map((r) => r.key));
  const checkBoard = (where: string, board: unknown) => {
    const b = board as { nodes?: Array<Record<string, unknown>>; beats?: Array<{ gen?: Record<string, unknown> }> } | null;
    for (const n of b?.nodes ?? []) {
      if ("modelId" in n) failures.push(`校验:${where} 的节点还有 modelId`);
      if (typeof n.modelKey === "string" && !keys.has(n.modelKey)) failures.push(`校验:${where} 的节点引用了不存在的模型 ${n.modelKey}`);
    }
    for (const e of b?.beats ?? []) {
      if (e.gen && "modelId" in e.gen) failures.push(`校验:${where} 的拍还有 gen.modelId`);
      if (typeof e.gen?.modelKey === "string" && !keys.has(e.gen.modelKey)) failures.push(`校验:${where} 的拍引用了不存在的模型 ${e.gen.modelKey}`);
    }
  };
  for (const row of await tx<{ project_id: string; slug: string; content: string; board: string }[]>`
    select project_id, slug, content::text as content, board::text as board from c_shots`) {
    const board = parseJson(row.board);
    checkBoard(`分镜 ${row.project_id}/${row.slug}`, board);
    if (!parseShotDoc({ ...(parseJson(row.content) as object), board }).success) failures.push(`校验:分镜 ${row.project_id}/${row.slug} 读不过`);
  }
  for (const v of await tx<{ project_id: string; version: number; source_snapshot: string }[]>`
    select project_id, version, source_snapshot::text as source_snapshot from c_project_versions where source_snapshot is not null`) {
    const snap = parseJson(v.source_snapshot) as { shots?: Array<{ slug: string; doc: unknown; board?: unknown }> } | null;
    for (const s of snap?.shots ?? []) {
      checkBoard(`源快照 ${v.project_id} 第 ${v.version} 版的分镜 ${s.slug}`, s.board);
      if (!parseShotDoc({ ...(s.doc as object), board: s.board }).success) failures.push(`校验:源快照 ${v.project_id} 第 ${v.version} 版的分镜 ${s.slug} 读不过`);
    }
  }
  const [stale] = await tx<{ assets: number; runs: number }[]>`
    select (select count(*)::int from c_assets where provenance ? 'modelId') as assets,
      (select count(*)::int from c_generation_executions where input ? 'modelId') as runs`;
  if (stale?.assets) failures.push(`校验:还有 ${stale.assets} 个生成任务的溯源带着模型 id`);
  if (stale?.runs) failures.push(`校验:还有 ${stale.runs} 条调用记录的任务输入带着模型 id`);
  for (const p of await tx<{ id: string; gen_defaults: string }[]>`select id, gen_defaults::text as gen_defaults from c_projects`) {
    const g = parseJson(p.gen_defaults) as Record<string, unknown> | null;
    if (g && ("videoModelId" in g || "promptModelId" in g)) failures.push(`校验:作品 ${p.id} 的生成默认还有模型 id`);
    for (const k of ["videoModelKey", "promptModelKey"]) if (g && typeof g[k] === "string" && !keys.has(g[k] as string)) failures.push(`校验:作品 ${p.id} 的生成默认引用了不存在的模型 ${String(g[k])}`);
  }
  return failures;
}

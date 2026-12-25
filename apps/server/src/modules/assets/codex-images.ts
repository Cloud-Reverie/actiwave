/**
 * 设定图(ADR-098):人物的定妆照和其他角度、场景的定场图、物品的本体图。
 * - 出一轮、补几个角度、一次给很多人定长相是同一个方法 generate:先要汇总(preview),再整批受理(同一个幂等键只受理一次)。
 * - 一张图一个素材,和画布板上的 AI 图片节点一样:批次号就是轮次,先出好的那张在完成时自动用上(@actiwave/db/jobs)。
 * - 每一格有自己的出图设置(visual.gen:提示词、模型、一轮几张);提示词没改过就跟随档案。
 * 小秘书的 codex_generate 走同一个方法,带来源运行 id。
 */
import { BadRequestException, Body, Controller, Get, HttpCode, Injectable, NotFoundException, Param, Post } from "@nestjs/common";
import { and, asc, desc, eq, inArray, sql } from "drizzle-orm";
import { z } from "zod";
import { cAssets, cCodexEntities, cProjects, cShots } from "@actiwave/db";
import { hydrateAssetFiles } from "@actiwave/db/files";
import { CODEX_ONLINE_MS } from "@actiwave/db/codex-link";
import { assetGenerateJob } from "@actiwave/queue";
import { entityImageUses } from "@actiwave/canvas-model";
import {
  CODEX_IMAGE_SLOTS, EntityCard, EntityId, PROMPT_TEXT_MAX, codexImageSlot, codexRoundSize, type CodexImageSlot,
} from "@actiwave/dsl";
import {
  CodexGenerateSchema, type CodexGenerateInput, type CodexGenerateItem, type CodexGenerateResult, type CodexImages, type CodexImageUse, type CodexRound, type CodexSlotImages,
} from "@actiwave/api";
import { db } from "../../infra/db/client";
import { CurrentUser, type AuthUser } from "../../common/decorators/current-user.decorator";
import { ZodValidationPipe } from "../../common/pipes/zod-validation.pipe";
import { LlmService } from "../llm/llm.service";
import { IMAGESET_SKILL_OF_TYPE, SKILLS } from "../llm/skills";
import { CodexLinkService } from "../codex-link/codex-link.service";
import { LOCAL_IMAGE_MODEL } from "../codex-link/local-text";
import { AssetsService, type AssetTx } from "./assets.service";
import { summarizeCosts, type BatchCost } from "./batch-summary";
import { codexSlotsOf, customPrompt, followPrompt, needsAnchor, promptBasis } from "./codex-image-prompt";
import { readWallDoc, roundKeyOf } from "./frame-wall";
import { pickImageModel, type Caller, type ImageModelPick } from "./model-pick";
import { imageUsable } from "./usable-image";

/** 提示词字数上限:出图模型的能力表认不出时按这个 */
const PROMPT_LIMIT = 2000;

/** 进程内调用的参数:小秘书发起时带来源运行 id;platform = 确认卡上选了平台模型;noAnchor = 用户说了没有定妆照也直接出其他角度 */
export type CodexGenerateCall = CodexGenerateInput & { originRunId?: string; platform?: boolean; noAnchor?: "go" };

interface Planned {
  card: EntityCard;
  slot: CodexImageSlot;
  problem?: string;
  model?: ImageModelPick;
  count: number;
  prompt: string;
  cost?: BatchCost;
}

@Injectable()
export class CodexImagesService {
  constructor(private readonly assets: AssetsService, private readonly llm: LlmService, private readonly codexLink: CodexLinkService) {}

  private async load(user: Pick<AuthUser, "id">, projectId: string) {
    const [project] = await db.select({ id: cProjects.id, stylePrompt: cProjects.stylePrompt }).from(cProjects)
      .where(and(eq(cProjects.id, projectId), eq(cProjects.ownerId, user.id))).limit(1);
    if (!project) throw new NotFoundException("作品不存在(或不属于你)");
    const cards = new Map((await db.select({ doc: cCodexEntities.doc, revision: cCodexEntities.revision }).from(cCodexEntities).where(eq(cCodexEntities.projectId, projectId)))
      .flatMap((r) => {
        const parsed = EntityCard.safeParse(r.doc);
        return parsed.success ? [[parsed.data.id, { card: parsed.data, revision: r.revision }] as const] : [];
      }));
    return { project, cards };
  }

  /** 这一格跟随档案时的提示词;人物的其他角度按照着定妆照画算 */
  async follow(card: EntityCard, slot: CodexImageSlot, stylePrompt: string, reference = needsAnchor(card.type, slot.slot)): Promise<string> {
    const skill = IMAGESET_SKILL_OF_TYPE[card.type];
    const template = (await this.llm.skillSettings(skill))?.userTemplate ?? SKILLS[skill]!.userTemplate;
    return followPrompt(card, slot, { template, stylePrompt, reference });
  }

  /** 这一格写提示词的字数上限(按会用的出图模型) */
  async promptMax(user: Pick<AuthUser, "id">, card: EntityCard, slot: CodexImageSlot): Promise<number> {
    const model = await pickImageModel(this.codexLink, IMAGESET_SKILL_OF_TYPE[card.type], card.visual.gen?.[slot.slot]?.modelKey, "这张图选的", { userId: user.id, origin: "manual" });
    return Math.min(("blocked" in model ? undefined : model.maxPromptChars) ?? PROMPT_LIMIT, PROMPT_TEXT_MAX);
  }

  /** 一个条目的各格:出图设置、出过的各轮候选(新→旧),以及哪些分镜照着它画 */
  async images(user: AuthUser, projectId: string, slug: string): Promise<CodexImages> {
    const { project, cards } = await this.load(user, projectId);
    const hit = cards.get(slug);
    if (!hit) throw new NotFoundException("实体卡不存在(或不属于你)");
    const { card, revision } = hit;
    const rounds = await this.rounds(projectId, slug);
    const slots = await Promise.all(CODEX_IMAGE_SLOTS[card.type].map(async (slot): Promise<CodexSlotImages> => {
      const gen = card.visual.gen?.[slot.slot];
      const followText = await this.follow(card, slot, project.stylePrompt);
      return {
        slot: slot.slot, followText, basis: promptBasis(followText), prompt: gen?.prompt ?? null, modelKey: gen?.modelKey ?? null,
        count: codexRoundSize(slot, gen), width: slot.width, height: slot.height, promptMax: await this.promptMax(user, card, slot),
        rounds: rounds.get(slot.slot) ?? [],
      };
    }));
    return { revision, slots, uses: await this.uses(projectId, card, [...cards.values()].map((c) => c.card)) };
  }

  /** 出过的各轮:新的一张一个素材,同一批算一轮;以前的图组一组一轮,里面的一张带 variant */
  private async rounds(projectId: string, slug: string): Promise<Map<string, CodexRound[]>> {
    const rows = await hydrateAssetFiles(db, await db.select().from(cAssets)
      .where(and(eq(cAssets.projectId, projectId), eq(cAssets.kind, "image"), sql`${cAssets.provenance} @> ${JSON.stringify({ entitySlug: slug })}::jsonb`))
      .orderBy(desc(cAssets.createdAt)));
    const bySlot = new Map<string, Map<string, { createdAt: Date; list: Array<{ no: number; candidate: CodexRound["candidates"][number] }> }>>();
    for (const row of rows) {
      const p = (row.provenance ?? {}) as { candidate?: unknown; modelKey?: unknown };
      const info = this.assets.infoOf(row);
      const error = typeof (row.meta as { error?: unknown } | null)?.error === "string" ? (row.meta as { error: string }).error : null;
      codexSlotsOf(row.provenance).forEach(({ slot, variant }, i) => {
        const item = variant === null ? undefined : info.items?.find((it) => it.slot === variant);
        const rounds = bySlot.get(slot) ?? new Map();
        const key = roundKeyOf(row);
        const round = rounds.get(key) ?? { createdAt: row.createdAt, list: [] };
        round.list.push({
          no: variant === null ? Number(p.candidate) || 0 : i,
          candidate: {
            assetId: row.id, variant, status: row.status as CodexRound["candidates"][number]["status"],
            url: variant === null ? info.url : (item?.url ?? null), error: item?.error ?? error,
            ...(p.modelKey === LOCAL_IMAGE_MODEL ? { local: true } : {}),
          },
        });
        rounds.set(key, round);
        bySlot.set(slot, rounds);
      });
    }
    return new Map([...bySlot].map(([slot, rounds]) => [slot, [...rounds].map(([round, r]) => ({
      round, createdAt: r.createdAt.toISOString(), candidates: r.list.sort((a, b) => a.no - b.no).map((c) => c.candidate),
    }))]));
  }

  /** 照着它画的拍,按格子和分镜合计;读不过校验的分镜跳过(画面与视频那页会列出来) */
  private async uses(projectId: string, card: EntityCard, codex: EntityCard[]): Promise<CodexImageUse[]> {
    const rows = await db.select({ slug: cShots.slug, title: cShots.title, doc: cShots.doc, board: cShots.board }).from(cShots)
      .where(eq(cShots.projectId, projectId)).orderBy(asc(cShots.createdAt), asc(cShots.slug));
    return rows.flatMap((r) => {
      const read = readWallDoc(r);
      if (!read.ok) return [];
      return entityImageUses(read.wall.doc, card, codex).map((u) => ({
        slot: u.slot, shotId: r.slug, title: r.title ?? read.wall.doc.title ?? null, beats: u.beatIds.length, firstBeatId: u.beatIds[0]!,
      }));
    });
  }

  async generate(user: Pick<AuthUser, "id">, projectId: string, input: CodexGenerateCall): Promise<CodexGenerateResult> {
    const { project, cards } = await this.load(user, projectId);
    const prior = input.preview ? null : await this.replay(db, projectId, input.idempotencyKey);
    if (prior) return prior;

    const seen = new Set<string>();
    const targets = input.items.map(({ entity, slot }) => {
      const card = cards.get(entity)?.card;
      if (!card) throw new BadRequestException(`设定条目「${entity}」已经不在了`);
      const def = codexImageSlot(card.type, slot);
      if (!def) throw new BadRequestException(`「${card.name}」没有「${slot}」这张图`);
      const key = `${entity}/${slot}`;
      if (seen.has(key)) throw new BadRequestException(`「${card.name}」的${def.label}重复出现`);
      seen.add(key);
      return { card, slot: def };
    });
    const caller: Caller = { userId: user.id, ...(input.originRunId ? { origin: "assistant", runId: input.originRunId, platform: input.platform === true } : { origin: input.items.length > 1 ? "batch" : "manual" }) };
    const planned = await this.plan(projectId, project.stylePrompt, targets, input, caller);

    if (input.preview) {
      const summary = await summarizeCosts(user.id, planned.map((p) => p.cost), input.poolTypeId, input.originRunId ? "assistant" : "manual");
      const local = planned.filter((p) => p.cost?.kind === "image" && p.cost.local);
      const device = local.length ? await this.codexLink.device(user.id) : null;
      return {
        status: "summary",
        items: planned.map((p, i): CodexGenerateItem => {
          const s = summary.items[i]!;
          // 估不出价就是没有可用的出图模型:受理时也会被拒,先说明
          const problem = p.problem ?? (s.estimateMpt === null ? "后台还没有可用的出图模型" : undefined);
          return { entity: p.card.id, name: p.card.name, slot: p.slot.slot, ...(problem ? { problem } : {}), amount: problem ? 0 : p.count, ...(p.model ? { model: p.model.label } : {}), ...s };
        }),
        totalMpt: summary.totalMpt, totalListMpt: summary.totalListMpt, shortMpt: summary.shortMpt,
        pools: summary.pools.map(({ id, name, balanceMpt, chargeMpt }) => ({ id, name, balanceMpt, chargeMpt })), options: summary.options,
        local: local.length ? { amount: local.reduce((n, p) => n + p.count, 0), device: device?.name ?? null, online: !!device && Date.now() - device.lastSeenAt.getTime() < CODEX_ONLINE_MS } : null,
      };
    }

    const going = planned.filter((p) => !p.problem);
    const skipped = planned.flatMap((p) => (p.problem ? [{ entity: p.card.id, slot: p.slot.slot, reason: p.problem }] : []));
    if (going.length === 0) throw new BadRequestException(skipped[0]!.reason);
    const inputs: Array<typeof cAssets.$inferInsert> = [];
    for (const p of going) {
      const filing = await this.assets.entityImageFiling(projectId, p.card.id, p.card.name, p.slot.label);
      for (let i = 0; i < p.count; i++) inputs.push({ projectId, kind: "image", status: "pending", createdBy: user.id, ...filing, provenance: this.provenance(p, i, input) });
    }
    const label = going.length > 1 ? "整批未受理:" : "这一轮没有受理:";
    try {
      return await db.transaction(async (tx) => {
        await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`codex-images:${projectId}:${input.idempotencyKey}`}))`);
        const again = await this.replay(tx, projectId, input.idempotencyKey);
        if (again) return again;
        const rows = await this.assets.acceptInto(tx, inputs, assetGenerateJob);
        return { status: "accepted" as const, replayed: false, assetIds: rows.map((r) => r.id), skipped };
      });
    } catch (error) {
      throw this.assets.acceptError(error, label);
    }
  }

  /** 每一格这次怎么出:提示词、模型、几张;出不了的带原因 */
  private async plan(projectId: string, stylePrompt: string, targets: Array<{ card: EntityCard; slot: CodexImageSlot }>, input: CodexGenerateCall, caller: Caller): Promise<Planned[]> {
    const models = new Map<string, ImageModelPick | { blocked: string }>();
    const anchors = await this.usableAnchors(projectId, targets.map((t) => t.card));
    const out: Planned[] = [];
    for (const { card, slot } of targets) {
      const gen = card.visual.gen?.[slot.slot];
      const count = input.count ?? codexRoundSize(slot, gen);
      const wantsAnchor = needsAnchor(card.type, slot.slot);
      const reference = wantsAnchor && anchors.has(card.id);
      const skill = IMAGESET_SKILL_OF_TYPE[card.type];
      const chosen = input.modelKey ?? gen?.modelKey;
      const key = `${skill}|${chosen ?? ""}`;
      const model = models.get(key) ?? (await pickImageModel(this.codexLink, skill, chosen, "这张图选的", caller));
      models.set(key, model);
      const problem = wantsAnchor && !card.visual.anchor?.assetId && input.noAnchor !== "go" ? "先定好长相，再出其他角度"
        : wantsAnchor && card.visual.anchor?.assetId && !reference ? "定妆照现在用不了，先换一张"
        : "blocked" in model ? model.blocked
        : reference && model.subjectRefs === 0 ? `「${model.label}」不收参考图，画不出同一个人，请换一个出图模型`
        : undefined;
      if (problem || "blocked" in model) { out.push({ card, slot, count, prompt: "", problem }); continue; }
      const prompt = gen?.prompt ? customPrompt(gen.prompt.text, Math.min(model.maxPromptChars ?? PROMPT_LIMIT, PROMPT_TEXT_MAX), reference) : await this.follow(card, slot, stylePrompt, reference);
      out.push({ card, slot, count, prompt, model,
        cost: { kind: "image", skill, modelKey: model.named ? model.key : undefined, amount: count, count, ...(model.local ? { local: true } : {}) } });
    }
    return out;
  }

  /** 定妆照现在能拿来当参考的人物 */
  private async usableAnchors(projectId: string, cards: EntityCard[]): Promise<Set<string>> {
    const refs = new Map(cards.flatMap((c) => (c.visual.anchor && z.uuid().safeParse(c.visual.anchor.assetId).success ? [[c.id, c.visual.anchor] as const] : [])));
    if (refs.size === 0) return new Set();
    const rows = new Map((await hydrateAssetFiles(db, await db.select().from(cAssets)
      .where(and(eq(cAssets.projectId, projectId), inArray(cAssets.id, [...refs.values()].map((r) => r.assetId)))))).map((r) => [r.id, r]));
    return new Set([...refs].flatMap(([id, ref]) => { const row = rows.get(ref.assetId); return row && imageUsable(row, ref.variant) ? [id] : []; }));
  }

  /** 一张图的溯源:哪个条目的哪一格、第几轮第几张、照着哪张画 */
  private provenance(p: Planned, index: number, input: CodexGenerateCall): Record<string, unknown> {
    const model = p.model!;
    const anchor = needsAnchor(p.card.type, p.slot.slot) ? p.card.visual.anchor : undefined;
    return {
      prompt: p.prompt,
      skill: IMAGESET_SKILL_OF_TYPE[p.card.type],
      width: p.slot.width,
      height: p.slot.height,
      // 只记点名的模型;跟着技能默认走的,调用时渠道没收下可以换下一个(ADR-083)
      ...(model.named ? { modelKey: model.key } : {}),
      ...(model.local ? { codexModel: model.local.model, codexEffort: model.local.effort } : {}),
      entitySlug: p.card.id,
      slot: p.slot.slot,
      batchKey: input.idempotencyKey,
      codexBatch: true,
      ...(p.count > 1 ? { candidate: index + 1, candidates: p.count } : {}),
      ...(anchor?.assetId ? { referenceAssetId: anchor.assetId, ...(anchor.variant ? { referenceVariant: anchor.variant } : {}) } : {}),
      ...(input.poolTypeId ? { poolTypeId: input.poolTypeId } : {}),
      ...(input.originRunId ? { originRunId: input.originRunId } : {}),
    };
  }

  /** 同一个幂等键已经受理过:返回首次的结果 */
  private async replay(conn: Pick<typeof db, "select"> | AssetTx, projectId: string, key: string): Promise<CodexGenerateResult | null> {
    const prior = await conn.select({ id: cAssets.id }).from(cAssets)
      .where(and(eq(cAssets.projectId, projectId), sql`${cAssets.provenance} @> ${JSON.stringify({ batchKey: key, codexBatch: true })}::jsonb`))
      .orderBy(asc(cAssets.createdAt), asc(cAssets.id));
    return prior.length ? { status: "accepted", replayed: true, assetIds: prior.map((r) => r.id), skipped: [] } : null;
  }
}

/** 正在出图的格子(设定集列表和小秘书用):条目 → 格子 */
export async function codexDrawing(conn: Pick<typeof db, "select">, projectId: string): Promise<Map<string, Set<string>>> {
  const rows = await conn.select({ provenance: cAssets.provenance }).from(cAssets)
    .where(and(eq(cAssets.projectId, projectId), eq(cAssets.kind, "image"), inArray(cAssets.status, ["pending", "generating"]), sql`${cAssets.provenance} ? 'entitySlug'`));
  const out = new Map<string, Set<string>>();
  for (const r of rows) {
    const slug = (r.provenance as { entitySlug?: unknown }).entitySlug;
    if (typeof slug !== "string") continue;
    const set = out.get(slug) ?? new Set<string>();
    for (const { slot } of codexSlotsOf(r.provenance)) set.add(slot);
    out.set(slug, set);
  }
  return out;
}

const idParam = new ZodValidationPipe(z.uuid());

@Controller("creator/projects")
export class CodexImagesController {
  constructor(private readonly images: CodexImagesService) {}

  /** 一个设定条目的各张图:出图设置、出过的各轮、哪些分镜照着它画 */
  @Get(":id/codex/:slug/images")
  list(@CurrentUser() user: AuthUser, @Param("id", idParam) id: string, @Param("slug", new ZodValidationPipe(EntityId)) slug: string) {
    return this.images.images(user, id, slug);
  }

  /** 给设定条目出图:出一轮、补几个角度、一次给多个人物定长相 */
  @Post(":id/codex/images")
  @HttpCode(200)
  generate(@CurrentUser() user: AuthUser, @Param("id", idParam) id: string, @Body(new ZodValidationPipe(CodexGenerateSchema)) input: CodexGenerateInput) {
    return this.images.generate(user, id, input);
  }
}

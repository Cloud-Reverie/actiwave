/**
 * AI 写提示词(修订 ADR-026,分镜改版第 2B 期,方案「提示词:来源自动标出,AI 写可选模型」「连带的规则」)。
 *
 * - 视频提示词写到拍上(Beat.videoprompt),画面提示词写到 AI 图片节点上(imageAi.prompt),设定图的写到设定条目那一格的出图设置上(visual.gen),各用自己的 skill。
 * - 服务端读这一版的剧本、画布板和设定,写好后直接作为一个操作写入(和网页保存同一个操作服务,在自己的事务里),
 *   连同指纹(sourceHash)。指纹算的是 AI 当时读到的内容,只在这里算;创作者等待时关掉页面,结果也不会丢。
 * - 操作的旧值是开始写时读到的那一版:写的时候这段提示词被别处改了,就是冲突,不写入,把文字交回页面。
 * - 「停止」按页面给的 writeId 取消:正在等模型的直接中断,已经写完还没写入的不再写入。取消登记只在这个进程里,
 *   服务重启时正在写的请求本来就断了。
 * - 用哪个文本模型:这次请求带的(要在创作者可选的列表里)→ 作品的写提示词模型(还在列表里才用)→ skill 路由上的。
 * - 字数上限按这一拍会用的视频模型(画面提示词按节点会用的出图模型),写的时候留一成余量。
 */
import { BadRequestException, Body, Controller, HttpCode, Injectable, NotFoundException, Param, Post } from "@nestjs/common";
import { z } from "zod";
import { promptWriteInputOf, type OpTarget, type ShotDoc, type ShotOp } from "@actiwave/canvas-model";
import { EntityCard, EntityId, PROMPT_TEXT_MAX, codexImageSlot, entityFactsLine, withCodexGen, type CodexImagePrompt, type GenPrompt } from "@actiwave/dsl";
import { CodexPromptWriteSchema, PromptWriteInputSchema, readGenDefaults, type CodexPromptWriteInput, type CodexPromptWriteResult, type PromptWriteInput, type PromptWriteResult } from "@actiwave/api";
import { CurrentUser, type AuthUser } from "../../common/decorators/current-user.decorator";
import { ZodValidationPipe } from "../../common/pipes/zod-validation.pipe";
import { LlmService } from "../llm/llm.service";
import { LOCAL_TEXT_MODEL } from "../codex-link/local-text";
import { BoardGenerateService } from "../assets/board-generate";
import { CodexImagesService } from "../assets/codex-images";
import { needsAnchor, promptBasis } from "../assets/codex-image-prompt";
import { ProjectsRepository } from "./projects.repository";
import { applyShotOps, readShotDoc } from "./shot-ops";

/** 正在写的(停止用):writeId → 谁发起的、怎么中断 */
const writing = new Map<string, { userId: string; projectId: string; abort: AbortController }>();

/** 模型交回的文字:去掉首尾空白和 markdown 围栏,超过上限的截断 */
export function cleanPromptText(raw: string): string {
  let text = raw.trim();
  const fenced = /^```[^\n]*\n([\s\S]*?)\n?```$/.exec(text);
  if (fenced) text = fenced[1]!.trim();
  return text.slice(0, PROMPT_TEXT_MAX);
}

@Injectable()
export class PromptWriteService {
  constructor(
    private readonly repo: ProjectsRepository,
    private readonly llm: LlmService,
    private readonly board: BoardGenerateService,
    private readonly codexImages: CodexImagesService,
  ) {}

  async write(user: AuthUser, projectId: string, slug: string, input: PromptWriteInput): Promise<PromptWriteResult> {
    const row = await this.repo.findOwned(projectId, user.id);
    if (!row) throw new NotFoundException("作品不存在(或不属于你)");
    const shotRow = await this.repo.findShotRow(projectId, slug);
    if (!shotRow) throw new NotFoundException("分镜不存在(或不属于你)");
    const doc = readShotDoc(slug, shotRow);
    const work = readGenDefaults(row.genDefaults);

    const found = this.target(doc, input.target);
    if (!found) return { status: "gone", warnings: [] };
    const { target, field, old, beatId, moment, skill } = found;
    const draft = old?.text ?? "";
    if (input.mode === "polish" && !draft.trim()) throw new BadRequestException("还没有可以润色的内容,先写一段或者让 AI 按剧本写");
    if (input.mode === "write" && !beatId) throw new BadRequestException("这个节点没有归属,没有剧本可以跟随,提示词要自己写(写了之后可以让 AI 润色)");

    const entities: EntityCard[] = (await this.repo.listCodex(projectId)).flatMap((r) => {
      const parsed = EntityCard.safeParse(r.doc);
      return parsed.success ? [parsed.data] : [];
    });
    const ctx = { stylePrompt: row.stylePrompt, entities };
    const read = beatId ? promptWriteInputOf(doc, beatId, ctx) : undefined;
    const modelKey = await this.modelFor(input.modelKey, work.promptModelKey);
    const max = await this.board.promptLimitOf(doc, input.target, work);
    const sentImages = await this.imagesFor(doc, input.target, work, entities);

    const text = await this.run(user, projectId, input.writeId, async (signal) => (await this.llm.runSkillOnce<string>(
      skill,
      {
        ...(read?.vars ?? { style: row.stylePrompt.trim() }),
        limit: String(Math.floor(max * 0.9)),
        draft: input.mode === "polish" ? draft : "",
        ...(sentImages ? { sentImages } : {}),
        ...(moment ? { moment } : {}),
      },
      { userId: user.id, projectId, signal, ...(modelKey ? { modelKey } : {}) },
    )).data);
    if (text === null) return { status: "cancelled", warnings: [] };
    const warnings = [...(read?.warnings ?? [])];
    if (text.length > max) warnings.push(`AI 写了 ${text.length} 字,超过模型的 ${max} 字上限,生成前要压缩一下`);

    const value: GenPrompt = { src: "ai", text, ...(read ? { sourceHash: read.sourceHash } : {}), writtenAt: new Date().toISOString() };
    const op: ShotOp = { op: "set", target, field, ...(old !== undefined ? { old } : {}), value };
    const result = await this.repo.transaction(projectId, (repo) =>
      applyShotOps(repo, { projectId, slug, userId: user.id, ops: [op], restorePoint: "idle" }),
    );
    const outcome = result.outcomes[0]!;
    if (outcome.status === "applied") return { status: "applied", op, revision: result.revision, text, warnings };
    if (outcome.status === "conflict") return { status: "conflict", text, warnings };
    if (outcome.rule === "target-missing") return { status: "gone", warnings };
    throw new BadRequestException(outcome.message ?? "提示词没能写入");
  }

  /** 登记、调用、清理:停止了返回 null;没写出内容抛错 */
  private async run(user: AuthUser, projectId: string, writeId: string, call: (signal: AbortSignal) => Promise<string>): Promise<string | null> {
    if (writing.has(writeId)) throw new BadRequestException("这次写提示词已经在进行了");
    const abort = new AbortController();
    writing.set(writeId, { userId: user.id, projectId, abort });
    let text: string;
    try {
      text = cleanPromptText(await call(abort.signal));
    } catch (err) {
      if (abort.signal.aborted) return null;
      throw err;
    } finally {
      writing.delete(writeId);
    }
    if (abort.signal.aborted) return null;
    if (!text) throw new BadRequestException("AI 这次没有写出内容,再试一次或者换一个模型");
    return text;
  }

  /**
   * AI 写设定图的画面提示词(ADR-098):读档案和画风写一段,写好存到这一格的出图设置里,连同档案的指纹(之后档案改了能看出来)。
   * 等的时候这一格的提示词被改过就是冲突,不写入,把文字交回页面。
   */
  async writeCodex(user: AuthUser, projectId: string, slug: string, input: CodexPromptWriteInput): Promise<CodexPromptWriteResult> {
    const row = await this.repo.findOwned(projectId, user.id);
    if (!row) throw new NotFoundException("作品不存在(或不属于你)");
    const read = async (repo: ProjectsRepository) => {
      const found = await repo.findCodexRow(projectId, slug);
      if (!found) throw new NotFoundException("实体卡不存在(或不属于你)");
      return { card: EntityCard.parse(found.doc), revision: found.revision };
    };
    const { card } = await read(this.repo);
    const slot = codexImageSlot(card.type, input.slot);
    if (!slot) throw new BadRequestException(`「${card.name}」没有「${input.slot}」这张图`);
    const old = card.visual.gen?.[slot.slot]?.prompt;
    if (input.mode === "polish" && !old?.text.trim()) throw new BadRequestException("还没有可以润色的内容,先写一段或者让 AI 按档案写");
    const modelKey = await this.modelFor(undefined, readGenDefaults(row.genDefaults).promptModelKey);
    const max = await this.codexImages.promptMax(user, card, slot);
    const basis = promptBasis(await this.codexImages.follow(card, slot, row.stylePrompt));
    const text = await this.run(user, projectId, input.writeId, async (signal) => (await this.llm.runSkillOnce<string>(
      "codex.entity.imageprompt",
      {
        type: { character: "人物", scene: "场景", item: "物品", custom: "设定" }[card.type],
        picture: `${slot.label}(${slot.compositionHint})`,
        name: card.name,
        appearance: card.visual.prompt,
        facts: entityFactsLine(card, { visualOnly: true }),
        profile: card.profile,
        style: row.stylePrompt,
        reference: needsAnchor(card.type, slot.slot) ? "定妆照会一起发给出图模型,写明和参考图是同一个人" : "",
        limit: String(Math.floor(max * 0.9)),
        draft: input.mode === "polish" ? old!.text : "",
      },
      { userId: user.id, projectId, signal, ...(modelKey ? { modelKey } : {}) },
    )).data);
    if (text === null) return { status: "cancelled" };
    return this.repo.transaction(projectId, async (repo): Promise<CodexPromptWriteResult> => {
      const now = await read(repo);
      const gen = now.card.visual.gen?.[slot.slot];
      if ((gen?.prompt?.text ?? "") !== (old?.text ?? "")) return { status: "conflict", text };
      const prompt: CodexImagePrompt = { src: "ai", text, basis, writtenAt: new Date().toISOString() };
      const doc: EntityCard = { ...now.card, visual: withCodexGen(now.card.visual, { [slot.slot]: { ...gen, prompt } }) };
      const saved = await repo.updateCodex(projectId, slug, { name: doc.name, doc }, now.revision);
      return saved ? { status: "applied", text, revision: saved.revision } : { status: "conflict", text };
    });
  }

  /**
   * 小秘书的 skill_draft(ADR-088/089):按给的这一版分镜(小秘书的工作副本,可能带着还没应用的修改)写一拍的视频提示词
   * 或一个 AI 图片节点的画面提示词,不写库,交回带指纹的值,由小秘书暂存进改动卡片。目标、skill、模型、字数上限和
   * 网页「AI 写」一样;note 是用户对写法的要求,单独一栏带给技能(不混进草稿:混进去会被当成要润色的正文);
   * 有草稿(polish)时在草稿上润色。
   * 没有归属的图片节点没有剧本可以跟随,只能润色。费用来源记 assistant、记在那一轮名下。
   * platform = 批量写的确认卡上选了「改用平台模型」(ADR-096)。
   */
  async draftPrompt(
    owner: { userId: string; projectId: string; runId: string; signal?: AbortSignal },
    doc: ShotDoc,
    to: PromptWriteInput["target"],
    opts: { note?: string; polish?: boolean; platform?: boolean },
  ): Promise<{ value: GenPrompt; warnings: string[] }> {
    const row = await this.repo.findOwned(owner.projectId, owner.userId);
    if (!row) throw new NotFoundException("作品不存在(或不属于你)");
    const found = this.target(doc, to);
    if (!found) throw new BadRequestException(to.kind === "beat" ? "这一拍不在了" : "这个图片节点不在了");
    const { old, beatId, moment, skill } = found;
    const current = old?.text ?? "";
    if (opts.polish && !current.trim()) throw new BadRequestException("还没有可以润色的内容");
    if (!opts.polish && !beatId) throw new BadRequestException("这个节点没有归属,没有剧本可以跟随,只能在现有提示词上润色");
    const work = readGenDefaults(row.genDefaults);
    const entities: EntityCard[] = (await this.repo.listCodex(owner.projectId)).flatMap((r) => {
      const parsed = EntityCard.safeParse(r.doc);
      return parsed.success ? [parsed.data] : [];
    });
    const read = beatId ? promptWriteInputOf(doc, beatId, { stylePrompt: row.stylePrompt, entities }) : undefined;
    const modelKey = await this.modelFor(undefined, work.promptModelKey);
    const max = await this.board.promptLimitOf(doc, to, work);
    const sentImages = await this.imagesFor(doc, to, work, entities);
    const { data } = await this.llm.runSkillOnce<string>(
      skill,
      {
        ...(read?.vars ?? { style: row.stylePrompt.trim() }),
        limit: String(Math.floor(max * 0.9)),
        draft: opts.polish ? current : "",
        note: opts.note?.trim() ?? "",
        ...(sentImages ? { sentImages } : {}),
        ...(moment ? { moment } : {}),
      },
      { userId: owner.userId, projectId: owner.projectId, signal: owner.signal, origin: "assistant", originRef: owner.runId, ...(modelKey ? { modelKey } : {}), ...(opts.platform ? { platform: true } : {}) },
    );
    const text = cleanPromptText(data);
    if (!text) throw new BadRequestException("AI 这次没有写出内容,再试一次");
    const warnings = [...(read?.warnings ?? [])];
    if (text.length > max) warnings.push(`AI 写了 ${text.length} 字,超过模型的 ${max} 字上限,生成前要压缩一下`);
    return { value: { src: "ai", text, ...(read ? { sourceHash: read.sourceHash } : {}), writtenAt: new Date().toISOString() }, warnings };
  }

  /** 这部作品写提示词用哪个模型(作品选的;没选为 undefined,按 skill 的默认):小秘书出批量写的确认卡前估价用 */
  async workModel(owner: { userId: string; projectId: string }): Promise<string | undefined> {
    const row = await this.repo.findOwned(owner.projectId, owner.userId);
    if (!row) throw new NotFoundException("作品不存在(或不属于你)");
    return this.modelFor(undefined, readGenDefaults(row.genDefaults).promptModelKey);
  }

  /** 停止:只能停自己在这部作品里发起的 */
  cancel(user: AuthUser, projectId: string, writeId: string): { cancelled: boolean } {
    const w = writing.get(writeId);
    if (!w || w.userId !== user.id || w.projectId !== projectId) return { cancelled: false };
    w.abort.abort();
    return { cancelled: true };
  }

  /** 视频提示词要知道这一拍生成时会带哪些图(首帧、尾帧、参考图);画面提示词不用 */
  private async imagesFor(doc: ShotDoc, to: PromptWriteInput["target"], work: ReturnType<typeof readGenDefaults>, entities: readonly EntityCard[]): Promise<string | undefined> {
    return to.kind === "beat" ? this.board.videoImagesOf(doc, to.beatId, work, entities) : undefined;
  }

  /** 写到哪:拍的视频提示词,或 AI 图片节点的画面提示词;不在了返回 undefined */
  private target(doc: ShotDoc, to: PromptWriteInput["target"]):
    | { target: OpTarget; field: string; old: GenPrompt | undefined; beatId?: string; moment?: string; skill: string }
    | undefined {
    if (to.kind === "beat") {
      const beat = doc.beats.find((b) => b.id === to.beatId);
      if (!beat) return undefined;
      return { target: { kind: "beat", beat: beat.id }, field: "videoprompt", old: beat.videoprompt, beatId: beat.id, skill: "shot.beat.videoprompt" };
    }
    const node = doc.board.nodes.find((n) => n.id === to.nodeId);
    if (!node) return undefined;
    if (node.kind !== "imageAi") throw new BadRequestException("只有 AI 图片节点有画面提示词");
    const owner = node.owner && doc.beats.some((b) => b.id === node.owner!.beatId) ? node.owner : undefined;
    return {
      target: { kind: "node", node: node.id },
      field: "prompt",
      old: node.prompt,
      ...(owner ? { beatId: owner.beatId, moment: owner.when === "end" ? "这一拍结束时的画面" : "这一拍开始时的画面" } : {}),
      skill: "shot.beat.imageprompt",
    };
  }

  /**
   * 用哪个文本模型(ADR-082):请求带的,或者作品选的;都没有用 skill 的默认模型。
   * 创作者点名的模型不会被换掉:下线了、不在了就拦下来,让创作者换一个。
   */
  private async modelFor(requested: string | undefined, work: string | undefined): Promise<string | undefined> {
    const key = requested ?? work;
    if (!key) return undefined;
    // 「我的 Codex」能不能用由选路判断(用不了时说明原因,不换平台模型;「改用平台模型」时按技能默认)
    if (key === LOCAL_TEXT_MODEL) return key;
    const { items } = await this.llm.listTextModels();
    const hit = items.find((m) => m.key === key);
    if (!hit) {
      throw new BadRequestException(requested
        ? "这个模型现在不能用来写提示词(没开放给创作者)"
        : "作品默认的写提示词模型已经不在了,请在作品设置里换一个模型");
    }
    if (hit.offline) {
      throw new BadRequestException(requested
        ? `模型「${hit.label}」已下线,请换一个模型`
        : `作品默认的写提示词模型「${hit.label}」已下线,请在作品设置里换一个模型`);
    }
    return key;
  }
}

@Controller("creator/projects")
export class PromptWriteController {
  constructor(private readonly prompts: PromptWriteService) {}

  /** AI 写提示词:写好后由服务端作为一个操作写入(要等 30~90 秒) */
  @Post(":id/shots/:slug/prompt-write")
  @HttpCode(200)
  write(
    @CurrentUser() user: AuthUser,
    @Param("id", new ZodValidationPipe(z.uuid())) id: string,
    @Param("slug") slug: string,
    @Body(new ZodValidationPipe(PromptWriteInputSchema)) body: PromptWriteInput,
  ): Promise<PromptWriteResult> {
    return this.prompts.write(user, id, slug, body);
  }

  /** AI 写设定图的画面提示词(ADR-098) */
  @Post(":id/codex/:slug/prompt-write")
  @HttpCode(200)
  writeCodex(
    @CurrentUser() user: AuthUser,
    @Param("id", new ZodValidationPipe(z.uuid())) id: string,
    @Param("slug", new ZodValidationPipe(EntityId)) slug: string,
    @Body(new ZodValidationPipe(CodexPromptWriteSchema)) body: CodexPromptWriteInput,
  ): Promise<CodexPromptWriteResult> {
    return this.prompts.writeCodex(user, id, slug, body);
  }

  /** 停止一次 AI 写提示词 */
  @Post(":id/prompt-writes/:writeId/cancel")
  @HttpCode(200)
  cancel(
    @CurrentUser() user: AuthUser,
    @Param("id", new ZodValidationPipe(z.uuid())) id: string,
    @Param("writeId", new ZodValidationPipe(z.uuid())) writeId: string,
  ): { cancelled: boolean } {
    return this.prompts.cancel(user, id, writeId);
  }
}

/**
 * 图鉴与结局文字的 AI 起草(ADR-063 C4)。
 * - 三个同步接口:组装上下文 → skill(结构化输出)→ 截断、校验 → 草稿。不写库:作者预览、采纳后用原来的保存按钮保存。
 * - 关键选择只在路径分析给出的候选里取,模型写了别的一律丢掉;基调不在 good/neutral/bad 里也丢掉。
 * - 预算预占由 runSkillOnce 的计量 provider 负责;并发与主题生成共用 generationSlots。
 */
import { BadGatewayException, BadRequestException, HttpException, Injectable, NotFoundException, ServiceUnavailableException, UnprocessableEntityException } from "@nestjs/common";
import { z, type ZodType } from "zod";
import { Condition, ENDING_TONE_VALUES, validateCondition, type EndingTone } from "@actiwave/dsl";
import { AnthropicRefusalError } from "@actiwave/llm";
import { enumeratePaths, normalizeCodexLabels, type PlayBundle, type PlayCodexLabels } from "@actiwave/runtime-core";
import { DRAFT_LIMITS, RECAP_DRAFT_QUOTES, type CodexEntryDraft, type CodexLabelsDraft, type EchoesDraft, type EndingHintDraft, type RecapDraft } from "@actiwave/api";
import { log } from "../../common/log";
import type { AuthUser } from "../../common/decorators/current-user.decorator";
import { generationSlots } from "../../common/generation-stream";
import { LlmService } from "../llm/llm.service";
import { ProjectsService } from "../projects/projects.service";
import { candidateLines, chapterScenes, choicesToEnding, clip, echoSpeakers, endingLines, endingText, entitySnippets, keyChoiceCandidates, otherEndingsText, recapSpeakers, variableLines } from "./drafts.context";

/** 模型产物(长度不在这里卡:超长由服务端截断,不因多写几个字整次失败) */
export const AiCodexEntrySchema = z.object({ title: z.string().optional(), intro: z.string(), bio: z.string() });
const AiLabelSet = z.object({
  title: z.string().optional(),
  character: z.string().optional(),
  item: z.string().optional(),
  scene: z.string().optional(),
  custom: z.string().optional(),
});
export const AiCodexLabelsSchema = z.object({ sets: z.array(AiLabelSet) });
export const AiEndingHintSchema = z.object({ hint: z.string(), hintShot: z.string().optional(), tone: z.string().optional() });
export const AiEchoesSchema = z.object({ echoes: z.array(z.object({ speaker: z.string(), text: z.string() })) });
/** 条件先不按 DSL 卡:形状不对的评语在服务端丢掉,不因一条写错整次失败 */
export const AiRecapSchema = z.object({
  event: z.string(),
  quotes: z.array(z.object({ speaker: z.string(), text: z.string(), condition: z.unknown().optional() })),
});

const TYPE_LABELS = { character: "人物", item: "物品", scene: "地点", custom: "词条" } as const;

@Injectable()
export class DraftsService {
  constructor(
    private readonly llm: LlmService,
    private readonly projects: ProjectsService,
  ) {}

  /** 跑一次起草 skill;错误统一成创作端能直接显示的提示 */
  private async run<T>(skill: string, input: Record<string, unknown>, user: AuthUser, projectId: string, schema: ZodType<T>): Promise<T> {
    const release = await generationSlots.acquire().catch((err: unknown) => {
      throw new HttpException(err instanceof Error ? err.message : "生成并发已达上限", 429);
    });
    try {
      return (await this.llm.runSkillOnce(skill, input, { userId: user.id, projectId, schema })).data;
    } catch (err) {
      if (err instanceof NotFoundException) throw new ServiceUnavailableException("AI 起草暂未开放(管理员尚未配置模型)");
      if (err instanceof HttpException) throw err;
      if (err instanceof AnthropicRefusalError) throw new UnprocessableEntityException("模型拒绝了这次请求,请调整内容后重试");
      log.warn(`${skill} 起草失败: ${err instanceof Error ? err.message : String(err)}`, { projectId });
      throw new BadGatewayException("AI 起草失败,请稍后重试");
    } finally {
      release();
    }
  }

  /** 草稿还组装不出发布包(如还没有剧情线)时为 null */
  private async bundleOrNull(user: AuthUser, projectId: string): Promise<PlayBundle | null> {
    return this.projects.playdata(user, projectId).catch((err: unknown) => {
      if (err instanceof BadRequestException) return null;
      throw err;
    });
  }

  async codexEntry(
    user: AuthUser,
    projectId: string,
    input: { slug: string; current?: { title?: string; intro?: string; bio?: string } },
  ): Promise<CodexEntryDraft> {
    const context = await this.llm.ownedProjectContext(user, projectId);
    const { entities } = await this.projects.codexList(user, projectId);
    const entity = entities.find((e) => e.slug === input.slug);
    if (!entity) throw new NotFoundException("条目不存在");
    const aliases = entity.player?.aliases ?? [];
    const bundle = await this.bundleOrNull(user, projectId);
    const snippets = bundle ? entitySnippets(bundle, { slug: entity.slug, name: entity.name, aliases }) : [];
    const cur = input.current ?? {};
    const current = [
      cur.title?.trim() ? `头衔:${cur.title.trim()}` : "",
      cur.intro?.trim() ? `一句介绍:${cur.intro.trim()}` : "",
      cur.bio?.trim() ? `小传:${cur.bio.trim()}` : "",
    ].filter(Boolean).join("\n");
    const data = await this.run(
      "codex.bio",
      {
        title: context.title,
        synopsis: context.synopsis ?? "",
        name: entity.name,
        type: entity.type,
        aliases: aliases.join("、"),
        profile: clip(entity.profile, 800),
        visual: clip(entity.visualPrompt, 300),
        snippets: snippets.join("\n"),
        current,
      },
      user,
      projectId,
      AiCodexEntrySchema,
    );
    const draft = {
      title: clip(data.title, DRAFT_LIMITS.title),
      intro: clip(data.intro, DRAFT_LIMITS.intro),
      bio: clip(data.bio, DRAFT_LIMITS.bio),
      snippets: snippets.length,
    };
    if (!draft.intro && !draft.bio) throw new BadGatewayException("AI 没有给出可用的草稿,请重试");
    return draft;
  }

  async codexLabels(user: AuthUser, projectId: string, input: { feeling?: string }): Promise<CodexLabelsDraft> {
    const context = await this.llm.ownedProjectContext(user, projectId);
    const { entities } = await this.projects.codexList(user, projectId);
    const categories = (Object.keys(TYPE_LABELS) as Array<keyof typeof TYPE_LABELS>)
      .map((type) => {
        const names = entities.filter((e) => e.type === type).map((e) => e.name);
        if (!names.length) return `- ${TYPE_LABELS[type]}:(暂无)`;
        return `- ${TYPE_LABELS[type]}(${names.length}):${names.slice(0, 8).join("、")}${names.length > 8 ? "等" : ""}`;
      })
      .join("\n");
    const data = await this.run(
      "work.codexLabels",
      { title: context.title, synopsis: context.synopsis ?? "", stylePrompt: context.stylePrompt ?? "", categories, feeling: input.feeling ?? "" },
      user,
      projectId,
      AiCodexLabelsSchema,
    );
    const sets = data.sets
      .map((s) => normalizeCodexLabels(s))
      .filter((s): s is PlayCodexLabels => !!s)
      .slice(0, 3);
    if (!sets.length) throw new BadGatewayException("AI 没有给出可用的名称,请重试");
    return { sets };
  }

  async endingHint(user: AuthUser, projectId: string, input: { shot: string; storyline?: string }): Promise<EndingHintDraft> {
    const context = await this.llm.ownedProjectContext(user, projectId);
    const bundle = await this.projects.playdata(user, projectId);
    if (!endingLines(bundle, input.shot, input.storyline).length) throw new BadRequestException("这个分镜不是结局");
    const candidates = keyChoiceCandidates(bundle, enumeratePaths(bundle).paths, input.shot, { storyline: input.storyline });
    const data = await this.run(
      "ending.hint",
      {
        title: context.title,
        synopsis: context.synopsis ?? "",
        ending: endingText(bundle, input.shot),
        otherEndings: otherEndingsText(bundle, input.shot),
        candidates: candidateLines(candidates),
      },
      user,
      projectId,
      AiEndingHintSchema,
    );
    const hint = clip(data.hint, DRAFT_LIMITS.hint);
    if (!hint) throw new BadGatewayException("AI 没有给出可用的提示,请重试");
    const pick = data.hintShot?.trim();
    const tone = data.tone?.trim();
    return {
      hint,
      hintShot: pick && candidates.some((c) => c.shot === pick) ? pick : null,
      tone: tone && (ENDING_TONE_VALUES as readonly string[]).includes(tone) ? (tone as EndingTone) : null,
      candidates: candidates.length,
    };
  }

  /** 回响(ADR-063 C7):说话人只取候选清单里的人物(写了名字也认),每人一条、至多三条;台词去掉 @ 后截到 120 字 */
  async echoes(user: AuthUser, projectId: string, input: { shot: string; storyline?: string }): Promise<EchoesDraft> {
    const context = await this.llm.ownedProjectContext(user, projectId);
    const bundle = await this.projects.playdata(user, projectId);
    if (!endingLines(bundle, input.shot, input.storyline).length) throw new BadRequestException("这个分镜不是结局");
    const { entities } = await this.projects.codexList(user, projectId);
    const characters = entities
      .filter((e) => e.type === "character")
      .map((e) => ({ slug: e.slug, name: e.name, profile: e.profile, aliases: e.player?.aliases ?? [] }));
    const speakers = echoSpeakers(bundle, input.shot, characters, { storyline: input.storyline });
    if (!speakers.length) throw new BadRequestException("设定集里还没有人物,先建人物再起草回响");
    const candidates = keyChoiceCandidates(bundle, enumeratePaths(bundle).paths, input.shot, { storyline: input.storyline });
    const data = await this.run(
      "ending.echoes",
      {
        title: context.title,
        synopsis: context.synopsis ?? "",
        ending: endingText(bundle, input.shot),
        choices: choicesToEnding(candidates),
        speakers: speakers.map((s) => s.line).join("\n"),
      },
      user,
      projectId,
      AiEchoesSchema,
    );
    const slugOf = new Map(speakers.flatMap((s) => [[s.slug, s.slug], [s.name, s.slug]] as const));
    const used = new Set<string>();
    const echoes = data.echoes
      .flatMap((e) => {
        const speaker = slugOf.get(e.speaker.trim());
        const text = clip(e.text.replace(/@/g, ""), DRAFT_LIMITS.echo);
        if (!speaker || !text || used.has(speaker)) return [];
        used.add(speaker);
        return [{ speaker, text }];
      })
      .slice(0, 3);
    if (!echoes.length) throw new BadGatewayException("AI 没有给出可用的回响,请重试");
    return { echoes, snippets: speakers.reduce((n, s) => n + s.snippets, 0) };
  }

  /**
   * 章节结算(ADR-064 E3):按本章各幕、变量声明与本章出场的人物起草完成事件与评语。
   * 说话人只取候选(写了名字也认);条件形状不对、引用了没声明的变量或类型不符的评语整条丢掉
   * (留着会变成无条件的那条,意思就反了);台词去掉 @ 后截到 120 字,完成事件截到 60 字;至多 6 条。
   */
  async recap(user: AuthUser, projectId: string, input: { chapter: string }): Promise<RecapDraft> {
    const context = await this.llm.ownedProjectContext(user, projectId);
    const bundle = await this.projects.playdata(user, projectId);
    const chapters = bundle.chapters ?? [];
    const index = chapters.findIndex((c) => c.id === input.chapter);
    const chapter = chapters[index];
    if (!chapter) throw new NotFoundException("章节不存在(先保存章节)");
    const scenes = chapterScenes(bundle, chapter.id);
    if (!scenes.length) throw new BadRequestException("这一章还没有分镜,先把分镜归到这一章再起草结算");
    const { entities } = await this.projects.codexList(user, projectId);
    const characters = entities
      .filter((e) => e.type === "character")
      .map((e) => ({ slug: e.slug, name: e.name, profile: e.profile, aliases: e.player?.aliases ?? [] }));
    const speakers = recapSpeakers(bundle, chapter.id, characters);
    if (!speakers.length) throw new BadRequestException("设定集里还没有在剧情里出场的人物,先建人物再起草结算");
    const data = await this.run(
      "chapter.recap",
      {
        title: context.title,
        synopsis: context.synopsis ?? "",
        chapter: [`第 ${index + 1} 章「${chapter.title}」`, chapter.epigraph ? `题记:${chapter.epigraph}` : ""].filter(Boolean).join("\n"),
        scenes: scenes.join("\n"),
        variables: variableLines(bundle, chapter.id),
        speakers: speakers.map((s) => s.line).join("\n"),
      },
      user,
      projectId,
      AiRecapSchema,
    );
    const event = clip(data.event.replace(/@/g, ""), DRAFT_LIMITS.event);
    if (!event) throw new BadGatewayException("AI 没有给出完成事件,请重试");
    const slugOf = new Map(speakers.flatMap((s) => [[s.slug, s.slug], [s.name, s.slug]] as const));
    const quotes: RecapDraft["quotes"] = [];
    let dropped = 0;
    for (const q of data.quotes) {
      const speaker = slugOf.get(q.speaker.trim());
      const text = clip(q.text.replace(/@/g, ""), DRAFT_LIMITS.echo);
      const cond = q.condition === undefined || q.condition === null ? null : Condition.safeParse(q.condition);
      if (!speaker || !text || (cond && (!cond.success || validateCondition(cond.data, bundle.variables).length > 0))) {
        dropped += 1;
        continue;
      }
      if (quotes.length >= RECAP_DRAFT_QUOTES) break;
      quotes.push({ speaker, text, ...(cond?.success ? { condition: cond.data } : {}) });
    }
    if (!quotes.length) throw new BadGatewayException("AI 没有给出可用的评语,请重试");
    return { event, quotes, scenes: scenes.length, dropped };
  }
}

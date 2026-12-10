import { BadRequestException, ConflictException, Injectable, NotFoundException } from "@nestjs/common";
import { and, eq, inArray } from "drizzle-orm";
import { cAssets, type CProjectRow } from "@actiwave/db";
import { assetIdOfKey, l10nKey, langFallbacks, LANG_NAMES, mentionResolver, readLanguages, translationIssues, type LocalizableWork, type LocalizationUnit } from "@actiwave/dsl";
import type { LocalizationAiResult, LocalizationCounts, LocalizationSaveInput, LocalizationSaveResult, LocalizationView } from "@actiwave/api";
import type { AuthUser } from "../../common/decorators/current-user.decorator";
import { LlmService } from "../llm/llm.service";
import { runDraftSkill } from "../llm/run-draft";
import { acceptTranslations, aiTodo, AiTranslationSchema, glossaryLines, nextBatch, promptItems, repairMentions, whereOf } from "./localization-ai";
import { resolveTexts, workUnits, type LocalizationRowLite, type ResolvedText } from "./localization-layers";
import { ProjectsRepository } from "./projects.repository";
import { ProjectsService } from "./projects.service";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** 实体 id → 这种语言的名字(译过的才有) */
function localizedNames(work: Pick<LocalizableWork, "codex">, texts: ReadonlyMap<string, ResolvedText>): Map<string, string> {
  return new Map(work.codex.flatMap((c) => {
    const t = texts.get(l10nKey.entity(c.id, "name"));
    return t ? [[c.id, t.value] as const] : [];
  }));
}

/**
 * 挪过位置的行(前面插了一句,原来的句子往下挪)在新位置存译文时,旧位置上那条已经跟着句子走的译文删掉;
 * 留着的话旧位置会把它当成「原文已改」显示出来,而那个位置上其实是新插进来的句子
 */
function movedAway(texts: ReadonlyMap<string, ResolvedText>, lang: string, saving: ReadonlySet<string>): string[] {
  const out: string[] = [];
  for (const key of saving) {
    const t = texts.get(key);
    if (t && t.lang === lang && t.from !== key && !saving.has(t.from)) out.push(t.from);
  }
  return out;
}

/** 同一部作品的同一种语言同时只跑一轮 AI 翻译(单实例服务,进程内记着就够) */
const translating = new Set<string>();

/**
 * 作品内容多语言(ADR-074):某种语言的译文读写。条目由 dsl localizationUnits 登记,
 * 文字译文记下翻译时的原文(原文改了 → 原文已改);素材的语言版本按资产记。
 */
@Injectable()
export class LocalizationsService {
  constructor(
    private readonly repo: ProjectsRepository,
    private readonly projects: ProjectsService,
    private readonly llm: LlmService,
  ) {}

  private async owned(user: AuthUser, id: string, lang: string): Promise<CProjectRow> {
    const row = await this.repo.findOwned(id, user.id);
    if (!row) throw new NotFoundException("作品不存在(或不属于你)");
    const languages = readLanguages(row.languages);
    if (!languages.targets.some((t) => t.lang === lang)) {
      throw new BadRequestException(`作品还没加上${LANG_NAMES[lang] ?? lang},先在语言设置里加上`);
    }
    return row;
  }

  private async unitsOf(id: string, row: CProjectRow) {
    const { work, hasVideo } = await this.projects.localizableWork(id, row);
    return { work, units: workUnits(work, hasVideo) };
  }

  private async rowsOf(id: string, lang: string): Promise<LocalizationRowLite[]> {
    return (await this.repo.listLocalizations(id, langFallbacks(lang))).map((r) => ({
      lang: r.lang, key: r.key, kind: r.kind, value: r.value, source: r.source, speech: r.speech, origin: r.origin, reviewed: r.reviewed,
    }));
  }

  private static counts(units: readonly LocalizationUnit[], texts: ReturnType<typeof resolveTexts>): LocalizationCounts {
    let done = 0;
    let stale = 0;
    for (const u of units) {
      const t = texts.get(u.key);
      if (t?.status === "done") done++;
      else if (t) stale++;
    }
    return { total: units.length, done, stale, missing: units.length - done - stale };
  }

  async get(user: AuthUser, id: string, lang: string): Promise<LocalizationView> {
    const row = await this.owned(user, id, lang);
    const { work, units } = await this.unitsOf(id, row);
    const rows = await this.rowsOf(id, lang);
    const texts = resolveTexts(units, rows, lang);
    const resolve = mentionResolver(work.codex, localizedNames(work, texts));
    // 原文已删:这种语言自己的文字译文里,没有被任何条目认领的(条目删了、挪走后也没找回)
    const claimed = new Set([...texts.values()].filter((t) => t.lang === lang).map((t) => t.from));
    const orphans = rows
      .filter((r) => r.lang === lang && r.kind === "text" && !claimed.has(r.key))
      .map((r) => ({ key: r.key, value: r.value, source: r.source }));
    return {
      lang,
      languages: readLanguages(row.languages),
      units: units.map((u) => {
        const t = texts.get(u.key);
        const issues = t ? translationIssues(u, t.value, lang, resolve) : [];
        return {
          ...u,
          value: t?.value ?? null,
          status: t?.status ?? "missing",
          ...(t && t.lang !== lang ? { from: t.lang } : {}),
          ...(t?.status === "stale" && t.row.source ? { was: t.row.source } : {}),
          ...(t?.row.origin ? { origin: t.row.origin } : {}),
          ...(t ? { reviewed: Boolean(t.row.reviewed) } : {}),
          ...(issues.length ? { issues } : {}),
        };
      }),
      media: rows
        .filter((r) => r.lang === lang && r.kind === "media")
        .flatMap((r) => {
          const assetId = assetIdOfKey(r.key);
          return assetId && UUID_RE.test(assetId) && UUID_RE.test(r.value) ? [{ assetId, variantAssetId: r.value, speech: Boolean(r.speech) }] : [];
        }),
      counts: LocalizationsService.counts(units, texts),
      orphans,
      assets: await this.projects.playerAssets(id, row),
    };
  }

  async save(user: AuthUser, id: string, lang: string, input: LocalizationSaveInput): Promise<LocalizationSaveResult> {
    const row = await this.owned(user, id, lang);
    const { work, units } = await this.unitsOf(id, row);
    const unitOf = new Map(units.map((u) => [u.key, u]));
    const removes: string[] = [];
    const upserts: Parameters<ProjectsRepository["saveLocalizations"]>[2] = [];
    const media: Array<{ asset: string; variant: string }> = [];
    for (const e of input.entries) {
      if (e.value === null || !e.value.trim()) {
        removes.push(e.key);
        continue;
      }
      const asset = assetIdOfKey(e.key);
      if (asset) {
        if (!UUID_RE.test(asset) || !UUID_RE.test(e.value)) throw new BadRequestException(`素材条目 ${e.key} 的资产 id 不对`);
        if (asset === e.value) throw new BadRequestException("语言版本不能是素材自己");
        media.push({ asset, variant: e.value });
        upserts.push({ key: e.key, kind: "media", value: e.value, source: null, speech: Boolean(e.speech), origin: e.origin ?? "human", reviewed: e.reviewed ?? true });
        continue;
      }
      const unit = unitOf.get(e.key);
      if (!unit) throw new BadRequestException(`没有这个条目:${e.key}(原文可能已删掉)`);
      const origin = e.origin ?? "human";
      upserts.push({ key: e.key, kind: "text", value: e.value, source: e.source ?? unit.source, speech: false, origin, reviewed: e.reviewed ?? origin === "human" });
    }
    if (media.length) await this.checkMedia(id, media);
    const before = resolveTexts(units, await this.rowsOf(id, lang), lang);
    removes.push(...movedAway(before, lang, new Set(upserts.filter((u) => u.kind === "text").map((u) => u.key))).filter((k) => !removes.includes(k)));

    const removed = await this.repo.transaction(id, (repo) => repo.saveLocalizations(id, lang, upserts, removes, user.id));

    // 存完重新对一遍:完成度与有问题的译文
    const rows = await this.rowsOf(id, lang);
    const texts = resolveTexts(units, rows, lang);
    const resolve = mentionResolver(work.codex, localizedNames(work, texts));
    const issues = upserts.flatMap((u) => {
      const unit = unitOf.get(u.key);
      return unit ? translationIssues(unit, u.value, lang, resolve).map((i) => ({ key: u.key, ...i })) : [];
    });
    return { saved: upserts.length, removed, counts: LocalizationsService.counts(units, texts), issues };
  }

  /**
   * AI 翻译下一批(ADR-074 第 2 期):名字没译完先译名字做词表,之后按批译正文;存下后返回还剩几条。
   * 一次只调一次模型(几十秒),创作端反复调用直到译完;中途停下不丢已译的。
   */
  async aiTranslate(user: AuthUser, id: string, lang: string, keys?: readonly string[]): Promise<LocalizationAiResult> {
    const lock = `${id}:${lang}`;
    if (translating.has(lock)) throw new ConflictException("这部作品正在翻译这种语言,等这一批译完再试");
    translating.add(lock);
    try {
      const row = await this.owned(user, id, lang);
      const { work, units } = await this.unitsOf(id, row);
      const texts = resolveTexts(units, await this.rowsOf(id, lang), lang);
      const todo = aiTodo(units, texts, lang);
      let batch: ReturnType<typeof nextBatch>;
      if (keys?.length) {
        // 指定的几条:不管译没译过都重译(翻译页「AI 重译」),名字照样进词表
        const unitOf = new Map(units.map((u) => [u.key, u]));
        const picked = keys.map((k) => unitOf.get(k));
        const missing = keys.filter((_k, i) => !picked[i]);
        if (missing.length) throw new BadRequestException(`没有这个条目:${missing[0]}(原文可能已删掉)`);
        batch = { phase: "text", units: [...new Set(picked as LocalizationUnit[])] };
      } else {
        if (!todo.length) return { phase: "done", translated: 0, remaining: 0, counts: LocalizationsService.counts(units, texts), issues: [] };
        batch = nextBatch(todo);
      }
      const source = readLanguages(row.languages).source;
      const out = await runDraftSkill(
        this.llm,
        "work.translate",
        {
          title: work.title,
          synopsis: [...(work.synopsis ?? "")].slice(0, 600).join(""),
          from: LANG_NAMES[source] ?? source,
          to: LANG_NAMES[lang] ?? lang,
          glossary: glossaryLines(units, texts),
          items: promptItems(batch.units, lang, (u) => whereOf(u, work)),
        },
        { userId: user.id, projectId: id, schema: AiTranslationSchema, what: "AI 翻译" },
      );
      const names = localizedNames(work, texts);
      const resolve = mentionResolver(work.codex, names);
      const accepted = acceptTranslations(batch.units, out, (unit, value) => repairMentions(unit, value, resolve, (entity) => names.get(entity)));
      if (accepted.length) {
        const upserts = accepted.map((a) => ({ key: a.unit.key, kind: "text" as const, value: a.value, source: a.unit.source, speech: false, origin: "ai" as const, reviewed: false }));
        const moved = movedAway(texts, lang, new Set(upserts.map((u) => u.key)));
        await this.repo.transaction(id, (repo) => repo.saveLocalizations(id, lang, upserts, moved, user.id));
      }

      const after = resolveTexts(units, await this.rowsOf(id, lang), lang);
      const resolveAfter = mentionResolver(work.codex, localizedNames(work, after));
      return {
        phase: batch.phase,
        translated: accepted.length,
        remaining: aiTodo(units, after, lang).length,
        counts: LocalizationsService.counts(units, after),
        issues: accepted.flatMap((a) => translationIssues(a.unit, a.value, lang, resolveAfter).map((i) => ({ key: a.unit.key, ...i }))),
      };
    } finally {
      translating.delete(lock);
    }
  }

  /** 素材的语言版本:两头都是本作的资产、同一种类;语言版本须已就绪、已采纳(发布时才收得进去) */
  private async checkMedia(id: string, pairs: Array<{ asset: string; variant: string }>): Promise<void> {
    const ids = [...new Set(pairs.flatMap((p) => [p.asset, p.variant]))];
    const found = await this.repo.conn
      .select({ id: cAssets.id, kind: cAssets.kind, status: cAssets.status, adopted: cAssets.adopted })
      .from(cAssets)
      .where(and(inArray(cAssets.id, ids), eq(cAssets.projectId, id)));
    const byId = new Map(found.map((a) => [a.id, a]));
    for (const p of pairs) {
      const a = byId.get(p.asset);
      const v = byId.get(p.variant);
      if (!a) throw new BadRequestException(`素材 ${p.asset} 不存在(或不属于本作品)`);
      if (!v) throw new BadRequestException(`语言版本 ${p.variant} 不存在(或不属于本作品)`);
      if (v.kind !== a.kind) throw new BadRequestException("语言版本要和原素材同一种类(图片换图片、视频换视频)");
      if (v.status !== "ready" || !v.adopted) throw new BadRequestException("语言版本还没就绪或没采纳");
    }
  }
}

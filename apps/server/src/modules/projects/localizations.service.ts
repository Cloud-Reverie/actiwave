import { BadRequestException, ConflictException, Injectable, NotFoundException } from "@nestjs/common";
import { and, eq, inArray } from "drizzle-orm";
import { cAssets, cLocalizations, type CProjectRow } from "@actiwave/db";
import { hydrateAssetFiles } from "@actiwave/db/files";
import {
  assetIdOfKey,
  l10nKey,
  langFallbacks,
  LANG_NAMES,
  mentionResolver,
  NARRATOR_SPEAKER,
  NARRATOR_VOICE,
  parseVoiceRef,
  readLanguages,
  renderTranslatedMentions,
  translationIssues,
  voiceWhoOf,
  type LocalizableWork,
  type LocalizationUnit,
} from "@actiwave/dsl";
import type {
  LocalizationAiResult,
  LocalizationCounts,
  LocalizationSaveInput,
  LocalizationSaveResult,
  LocalizationSpeaker,
  LocalizationView,
  LocalizationVoiceResult,
  LocalizationVoiceState,
} from "@actiwave/api";
import type { AuthUser } from "../../common/decorators/current-user.decorator";
import { storage } from "../../infra/storage";
import { AssetsService } from "../assets/assets.service";
import { LlmService } from "../llm/llm.service";
import { runDraftSkill } from "../llm/run-draft";
import { acceptTranslations, aiTodo, AiTranslationSchema, glossaryLines, nextBatch, planBatches, promptItems, repairMentions, whereOf, type AiPlan } from "./localization-ai";
import { resolveTexts, workUnits, type LocalizationRowLite, type ResolvedText, type RowVoice } from "./localization-layers";
import { ProjectsRepository } from "./projects.repository";
import { ProjectsService, toLite } from "./projects.service";

/** 小秘书发起的补翻(ADR-088):费用记在哪一轮名下(来源 assistant),停止信号 */
/** 小秘书发起的补翻:记在哪一轮名下;platform = 确认卡上选了「改用平台模型」(不交给我的 Codex) */
export interface AiTranslateBy { runId: string; signal?: AbortSignal; platform?: boolean }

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

/** 一种语言的音色表:who(实体 id / narrator)→ 音色 id;回退链上具体的一级优先 */
function resolveVoiceTable(rows: readonly LocalizationRowLite[], lang: string): Map<string, string> {
  const out = new Map<string, string>();
  for (const code of langFallbacks(lang)) {
    for (const r of rows) {
      if (r.lang !== code || r.kind !== "voice" || !r.key.startsWith("voice/")) continue;
      const who = r.key.slice("voice/".length);
      if (who && !out.has(who) && parseVoiceRef(r.value)) out.set(who, r.value);
    }
  }
  return out;
}

/** 配音资产的状态(翻译页每句旁显示);pending、generating 都算生成中 */
interface VoiceAsset {
  status: LocalizationVoiceState["status"];
  adopted: boolean;
  url: string | null;
  ms?: number;
  error?: string;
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
    private readonly assets: AssetsService,
  ) {}

  private async owned(user: Pick<AuthUser, "id">, id: string, lang: string): Promise<CProjectRow> {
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
    return (await this.repo.listLocalizations(id, langFallbacks(lang))).map(toLite);
  }

  /** 配音资产 → 状态、地址、时长;不属于本作品或不是音频的不认 */
  private async voiceAssets(id: string, ids: readonly string[]): Promise<Map<string, VoiceAsset>> {
    const uuids = [...new Set(ids)].filter((x) => UUID_RE.test(x));
    const out = new Map<string, VoiceAsset>();
    if (!uuids.length) return out;
    const found = await this.repo.conn.select().from(cAssets)
      .where(and(inArray(cAssets.id, uuids), eq(cAssets.projectId, id), eq(cAssets.kind, "audio")));
    for (const a of await hydrateAssetFiles(this.repo.conn, found)) {
      const ms = (a.provenance as { durationMs?: unknown } | null)?.durationMs;
      const error = (a.meta as { error?: unknown } | null)?.error;
      const ready = a.status === "ready" && Boolean(a.storageKey);
      out.set(a.id, {
        status: ready ? "ready" : a.status === "failed" ? "failed" : "pending",
        adopted: a.adopted,
        url: ready ? storage.publicUrl(a.storageKey!) : null,
        ...(typeof ms === "number" ? { ms: Math.max(0, Math.round(ms)) } : {}),
        ...(a.status === "failed" && typeof error === "string" ? { error } : {}),
      });
    }
    return out;
  }

  /** 有台词的人物与旁白(音色表的行),按台词多少排 */
  private static speakers(units: readonly LocalizationUnit[], work: LocalizableWork, narratorVoice: string | null): LocalizationSpeaker[] {
    const lines = new Map<string, number>();
    for (const u of units) {
      const who = u.speaker ? voiceWhoOf(u.speaker, work.codex) : null;
      if (who) lines.set(who, (lines.get(who) ?? 0) + 1);
    }
    const cardOf = new Map(work.codex.map((c) => [c.id, c]));
    return [...lines]
      .map(([who, n]) => {
        const card = cardOf.get(who);
        const voice = who === NARRATOR_VOICE ? narratorVoice : (card?.audio?.voice ?? null);
        return { who, name: who === NARRATOR_VOICE ? NARRATOR_SPEAKER : (card?.name ?? who), sourceVoice: parseVoiceRef(voice) ? voice : null, lines: n };
      })
      .sort((a, b) => b.lines - a.lines || a.name.localeCompare(b.name));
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
    // 译文的配音(第 4 期):每句的状态;生成好还没收进作品的条数让翻译页去 settle
    const voiced = units.flatMap((u) => {
      const v = u.speaker ? texts.get(u.key)?.row.voice : undefined;
      return v ? [v.asset.assetId] : [];
    });
    const voiceAssets = await this.voiceAssets(id, voiced);
    const voiceOf = (t: ResolvedText | undefined): LocalizationVoiceState | undefined => {
      const v = t?.row.voice;
      const a = v ? voiceAssets.get(v.asset.assetId) : undefined;
      if (!v || !a) return undefined;
      return { assetId: v.asset.assetId, status: a.status, matches: v.text === t!.value, url: a.url, ...(a.ms !== undefined ? { ms: a.ms } : {}), ...(a.error ? { error: a.error } : {}) };
    };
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
          ...(u.speaker ? { who: voiceWhoOf(u.speaker, work.codex) } : {}),
          ...(u.speaker && voiceOf(t) ? { voice: voiceOf(t) } : {}),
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
      speakers: LocalizationsService.speakers(units, work, row.narratorVoice),
      voices: Object.fromEntries(resolveVoiceTable(rows, lang)),
      unsettled: [...voiceAssets.values()].filter((a) => a.status === "ready" && !a.adopted).length,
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
      if (e.key.startsWith("voice/")) {
        // 音色表(第 4 期):voice/<实体 id 或 narrator>
        const who = e.key.slice("voice/".length);
        if (who !== NARRATOR_VOICE && !work.codex.some((c) => c.id === who)) throw new BadRequestException(`音色条目 ${e.key} 指的人物不在设定集里`);
        if (!parseVoiceRef(e.value)) throw new BadRequestException("音色 id 格式应为 minimax:<voice_id>");
        upserts.push({ key: e.key, kind: "voice", value: e.value.trim(), source: null, speech: false, origin: "human", reviewed: true });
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
    // 挪了位置的句子在新位置存译文:配音跟着句子走(旧位置那条会被删掉)
    for (const u of upserts) {
      const t = u.kind === "text" ? before.get(u.key) : undefined;
      if (t && t.lang === lang && t.from !== u.key && t.row.voice) u.voice = t.row.voice;
    }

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
   * 补翻这种语言还要译多少(小秘书的补翻确认卡,ADR-088):条数、原文字数,按分批预估每次调用的 token。
   * 和 aiTranslate 不带 keys 时挑的是同一批条目。
   */
  async aiPlan(user: Pick<AuthUser, "id">, id: string, lang: string): Promise<AiPlan> {
    const row = await this.owned(user, id, lang);
    const { units } = await this.unitsOf(id, row);
    const texts = resolveTexts(units, await this.rowsOf(id, lang), lang);
    return planBatches(aiTodo(units, texts, lang), [...glossaryLines(units, texts)].length);
  }

  /**
   * AI 翻译下一批(ADR-074 第 2 期):名字没译完先译名字做词表,之后按批译正文;存下后返回还剩几条。
   * 一次只调一次模型(几十秒),创作端反复调用直到译完;中途停下不丢已译的。
   */
  async aiTranslate(user: Pick<AuthUser, "id">, id: string, lang: string, keys?: readonly string[], by?: AiTranslateBy): Promise<LocalizationAiResult> {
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
        {
          userId: user.id, projectId: id, schema: AiTranslationSchema, what: "AI 翻译",
          ...(by ? { origin: "assistant" as const, originRef: by.runId, signal: by.signal, ...(by.platform ? { platform: true } : {}) } : {}),
        },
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

  /**
   * 按句生成译文配音(ADR-074 第 4 期,同 ADR-058):每句用这种语言音色表里说话人的音色念当前译文
   * (@ 引用念成这种语言的名字),整批同一事务受理;受理时就把 { 音频资产, 译文 } 记到译文上(生成中),
   * 之后译文改了配音就不播。有一句不合格整批不受理,逐条列出原因。
   */
  async generateVoices(user: AuthUser, id: string, lang: string, keys: readonly string[]): Promise<LocalizationVoiceResult> {
    const row = await this.owned(user, id, lang);
    const { work, units } = await this.unitsOf(id, row);
    const rows = await this.rowsOf(id, lang);
    const texts = resolveTexts(units, rows, lang);
    const table = resolveVoiceTable(rows, lang);
    const unitOf = new Map(units.map((u) => [u.key, u]));
    const names = localizedNames(work, texts);
    const resolve = mentionResolver(work.codex, names);
    const nameOf = (token: string) => {
      const entity = resolve(token);
      return entity ? (names.get(entity) ?? work.codex.find((c) => c.id === entity)?.name) : undefined;
    };
    const langName = LANG_NAMES[lang] ?? lang;
    const seen = new Set<string>();
    const problems: string[] = [];
    const plans: Array<{ key: string; lang: string; text: string; voice: string; speaker: string; from: string; value: string }> = [];
    for (const key of keys) {
      if (seen.has(key)) throw new BadRequestException(`同一句重复出现:${key}`);
      seen.add(key);
      const unit = unitOf.get(key);
      if (!unit) { problems.push(`没有这个条目:${key}(原文可能已删掉)`); continue; }
      if (!unit.speaker) { problems.push(`「${unit.label}」不是台词,不配音`); continue; }
      const t = texts.get(key);
      const spoken = t ? renderTranslatedMentions(t.value, nameOf).trim() : "";
      if (!t || !spoken) { problems.push(`「${unit.label}」还没有${langName}译文`); continue; }
      const who = voiceWhoOf(unit.speaker, work.codex);
      const speaker = who === NARRATOR_VOICE ? NARRATOR_SPEAKER : (work.codex.find((c) => c.id === who)?.name ?? unit.speaker.replace(/^@/, ""));
      if (!who) { problems.push(`「${unit.label}」的「${speaker}」不是设定集里的人物,没有音色`); continue; }
      const voice = table.get(who);
      if (!voice) { problems.push(`「${speaker}」还没选${langName}音色`); continue; }
      plans.push({ key, lang: t.lang, text: spoken, voice, speaker, from: t.from, value: t.value });
    }
    if (problems.length) throw new BadRequestException(`整批未受理:${[...new Set(problems)].join(";")}`);
    const accepted = await this.assets.acceptTranslationVoices(user, id, plans, async (tx, assets) => {
      for (const [i, p] of plans.entries()) {
        const voice: RowVoice = { asset: { assetId: assets[i]!.id }, text: p.value };
        await tx.update(cLocalizations).set({ voice, updatedAt: new Date() })
          .where(and(eq(cLocalizations.projectId, id), eq(cLocalizations.lang, p.lang), eq(cLocalizations.key, p.from)));
      }
    });
    return { accepted: plans.map((p, i) => ({ key: p.key, assetId: accepted[i]!.id })) };
  }

  /** 生成好的译文配音收进作品(采纳,同对白配音);返回收进了几条 */
  async settleVoices(user: AuthUser, id: string, lang: string): Promise<{ adopted: number }> {
    await this.owned(user, id, lang);
    const rows = await this.rowsOf(id, lang);
    const ids = rows.flatMap((r) => (r.kind === "text" && r.voice ? [r.voice.asset.assetId] : []));
    const states = await this.voiceAssets(id, ids);
    let adopted = 0;
    for (const [assetId, a] of states) {
      if (a.status !== "ready" || a.adopted) continue;
      await this.assets.adopt(user, id, assetId);
      adopted++;
    }
    return { adopted };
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

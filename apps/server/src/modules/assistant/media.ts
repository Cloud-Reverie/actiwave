/**
 * 小秘书的媒体生成(ADR-089、ADR-096):出首帧、生成视频、台词配音、定妆照和设定图的确认卡,确认后的受理,和配音的服务端写回。
 * - 出卡:逐项预检,和手动批量生成同一个方法(画布板批量的预览;配音的 planVoices),估价按小秘书发起的挑池顺序。
 *   出首帧和视频按库里已保存的分镜算,还在暂存改动里的拍标成生成不了;配音按带着暂存改动的剧本算(先改台词再配音是常见的做法),
 *   这几镜有暂存的改动时卡上提醒先应用。
 *   已经有的、正在生成的不再出(用户点名重出的除外),全片一起提也只算还没有的。
 *   定妆照和设定图按库里已保存的设定算,每个条目一项;正在出的不重出。
 * - 确认:这几镜在这个对话里还有没应用的改动就不能确认;按最新内容把卡重算一遍,要生成的项、数量和标价有变化就不执行,
 *   请用户让小秘书重出一张。
 * - 受理:画布板批量受理(带回答、来源运行 id,幂等键由运行 id 推出)或逐镜受理配音;受理完动作轮就结束,生成在后台继续。
 * - 进度:从生成任务现在的状态算;配音生成好之后由 followVoices 写回台词(按台词 id 找到这一句,原文没变才写,经分镜操作服务)。
 */
import { BadRequestException, ConflictException, Injectable } from "@nestjs/common";
import { and, eq, inArray, sql } from "drizzle-orm";
import {
  entitySettingsPending, isEntityMedia, MEDIA_COUNTER, MEDIA_WHAT, mediaAsks, mediaItemGoes, mediaNoun, mediaSettingsPending, mediaTooMany, mediaTotals,
  resolveEntityTargets, resolveMediaTargets, slotsToDraw, stagedForMedia, toolError, ToolInputError, type StagedForMedia,
  type ActionRecord, type CodexGenerateArgs, type EntityMediaKind, type EntityTarget, type LocalPlan, type MediaAnswers, type MediaGenerateArgs, type MediaItem, type MediaKind, type MediaProgress, type MediaProposal,
  type MediaTarget, type ToolOutput, type VoiceFollow,
} from "@actiwave/assistant";
import { setOp, type ShotDoc } from "@actiwave/canvas-model";
import { EntityCard, type Project } from "@actiwave/dsl";
import { BOARD_BATCH_MAX } from "@actiwave/api";
import { formatPoints, speechBillingChars } from "@actiwave/db/price";
import { cAssets, cAssistantChangesets, cAssistantRuns, cCodexEntities, cProjects, cShots, type CAssistantRunRow } from "@actiwave/db";
import { db } from "../../infra/db/client";
import { log } from "../../common/log";
import { AssetsService, VOICE_SKILL } from "../assets/assets.service";
import { BoardGenerateService } from "../assets/board-generate";
import { CodexImagesService, codexDrawing } from "../assets/codex-images";
import { summarizeCosts, type BatchCost } from "../assets/batch-summary";
import { ProjectsRepository } from "../projects/projects.repository";
import { beatKey } from "../assets/frame-wall";
import { applyShotOps, readShotDoc } from "../projects/shot-ops";
import { stagedOf } from "./changesets";

/** 配音任务过了这么久还没好就不再等(标为失败) */
const VOICE_FOLLOW_MS = 24 * 3600_000;
const STAGED = "还在暂存的改动里,应用之后才能生成";

const clip = (s: string, n: number) => ([...s].length > n ? `${[...s].slice(0, n).join("")}…` : s);
const owned = (userId: string) => ({ id: userId });

const sameTarget = (a: MediaItem, b: MediaItem) =>
  a.shotId === b.shotId && a.beatId === b.beatId && a.lineId === b.lineId && a.entityId === b.entityId && (a.slots ?? []).join() === (b.slots ?? []).join();
/** 卡上的一项和重算的一项是不是一回事(标价、数量、要不要生成、台词原文、在不在创作者电脑上出) */
const sameItem = (a: MediaItem, b: MediaItem) =>
  sameTarget(a, b) && a.category === b.category &&
  a.amount === b.amount && a.estimateListMpt === b.estimateListMpt && (a.text ?? "") === (b.text ?? "") && !!a.local === !!b.local;
/** 卡上选了「改用平台模型」时:重算(按平台模型)的一项和卡上这一项改用平台模型时的预估对得上 */
const samePlatformItem = (fresh: MediaItem, card: MediaItem) =>
  sameTarget(fresh, card) && fresh.category === card.category &&
  fresh.amount === card.amount && (fresh.text ?? "") === (card.text ?? "") && !fresh.local &&
  fresh.estimateMpt === (card.local ? (card.platformMpt ?? null) : card.estimateMpt);

/** 按卡上的回答可能会生成的几类;其余的这次不生成 */
const POSSIBLE: ReadonlyArray<MediaItem["category"]> = ["go", "noImage", "unusable", "prefer", "noAnchor"];
const isBusy = (status: string | undefined) => status === "pending" || status === "generating";

export interface MediaPlan {
  items: MediaItem[];
  pool: { name: string; balanceMpt: number } | null;
  short: boolean;
  /** 有的项交给我的 Codex 出(第四期):哪台电脑,改用平台模型时的预估 */
  local: LocalPlan | null;
}

@Injectable()
export class MediaActions {
  constructor(
    private readonly board: BoardGenerateService,
    private readonly assets: AssetsService,
    private readonly codexImages: CodexImagesService,
  ) {}

  // ---------- 出卡 ----------

  /**
   * media_generate 的处理函数。staged:这一轮暂存的改动涉及的分镜(卡上提醒先应用)。
   * 一项都生成不了时不出卡,把原因告诉模型;出首帧、视频时这几镜的画布板或作品的生成默认刚改、还没应用,也不出卡
   * (卡按已应用的设置估价,会不准),请模型让用户先应用。
   */
  async propose(
    owner: { userId: string; projectId: string; runId: string },
    project: Project,
    args: MediaGenerateArgs,
    staged: StagedForMedia,
  ): Promise<{ output: ToolOutput; card: boolean }> {
    let targets: MediaTarget[];
    try {
      targets = resolveMediaTargets(project, args);
    } catch (err) {
      if (err instanceof ToolInputError) return { output: toolError(err.message), card: false };
      throw err;
    }
    const unapplied = mediaSettingsPending(args.kind, targets, staged);
    if (unapplied) return { output: toolError(unapplied), card: false };
    const plan = await this.plan(owner, args.kind, targets, project);
    const tooMany = mediaTooMany(args.kind, plan.items.filter((i) => POSSIBLE.includes(i.category)).length);
    if (tooMany) return { output: toolError(tooMany), card: false };
    return this.card(args.kind, plan, { ...(args.answers ?? {}) }, {
      shots: targets.map((t) => ({ id: t.shotId, title: t.title })), pending: targets.some((t) => staged.shots.has(t.shotId)),
    });
  }

  /** codex_generate 的处理函数(ADR-096):定妆照、设定图。这几个条目或画风刚改、还没应用时不出卡 */
  async proposeEntities(owner: { userId: string; projectId: string; runId: string }, project: Project, args: CodexGenerateArgs, staged: StagedForMedia): Promise<{ output: ToolOutput; card: boolean }> {
    let targets: EntityTarget[];
    try {
      targets = resolveEntityTargets(project, args);
    } catch (err) {
      if (err instanceof ToolInputError) return { output: toolError(err.message), card: false };
      throw err;
    }
    const unapplied = entitySettingsPending(targets, staged);
    if (unapplied) return { output: toolError(unapplied), card: false };
    const plan = await this.planEntities(owner, args.kind, targets);
    return this.card(args.kind, plan, args.noAnchor ? { noAnchor: args.noAnchor } : {}, {
      shots: [], entities: targets.map((t) => ({ id: t.entityId, name: t.name })), pending: false,
    });
  }

  /** 预检的结果 → 确认卡和给模型的话;一项都生成不了时不出卡,把原因告诉模型 */
  private card(kind: MediaKind, plan: MediaPlan, answers: MediaAnswers, about: Pick<MediaProposal, "shots" | "entities" | "pending">): { output: ToolOutput; card: boolean } {
    const what = MEDIA_WHAT[kind];
    const unit = MEDIA_COUNTER[kind];
    const possible = plan.items.filter((i) => POSSIBLE.includes(i.category));
    const have = plan.items.filter((i) => i.category === "done");
    const reasons = plan.items.filter((i) => !possible.includes(i) && !have.includes(i)).map((i) => `${i.label}:${i.message ?? "这次不生成"}`);
    // 已经有的按原因合计,不逐条列
    const haveWhy = new Map<string, number>();
    for (const i of have) haveWhy.set(i.message ?? "已经有了", (haveWhy.get(i.message ?? "已经有了") ?? 0) + 1);
    const haveText = [...haveWhy].map(([why, n]) => `${n} ${unit}${why}`).join(",");
    if (possible.length === 0) {
      const text = have.length > 0
        ? `没有要${what}的${mediaNoun(kind)}:${haveText},不用再出。用户要重出就带上 redo=true。`
        : `没有可以${what}的${mediaNoun(kind)}。`;
      return { card: false, output: { text: [text, ...reasons.slice(0, 20).map((r) => `- ${r}`)].join("\n"), summary: `没有可以${what}的${mediaNoun(kind)}` } };
    }
    const totals = mediaTotals(plan.items, answers);
    const proposal: MediaProposal = {
      kind: "media_generate", media: kind, ...about,
      items: plan.items, answers, count: totals.count, estimateMpt: totals.estimateMpt, pool: plan.pool, short: plan.short,
      ...(plan.local ? { local: plan.local } : {}),
    };
    const asks = mediaAsks(plan.items);
    const byCat = (c: MediaItem["category"]) => plan.items.filter((i) => i.category === c).length;
    const parts = [
      `能直接生成 ${byCat("go")} ${unit}`,
      asks.includes("prefer") ? `${byCat("prefer")} ${unit}首尾帧和参考图都接了,要用户选用哪边` : "",
      asks.includes("unusable") ? `${byCat("unusable")} ${unit}接了用不上的图(${answers.unusable === "drop" ? "卡上先选了不带它" : "缺省跳过"})` : "",
      asks.includes("noImage") ? `${byCat("noImage")} ${unit}一张图都没接(${answers.noImage === "go" ? "卡上先选了直接出" : "缺省跳过"})` : "",
      asks.includes("noAnchor") ? `${byCat("noAnchor")} 个人物还没有定妆照(${answers.noAnchor === "go" ? "卡上先选了直接出" : "缺省跳过,建议先定妆照"})` : "",
      haveText,
      reasons.length ? `${reasons.length} ${unit}这次不生成` : "",
    ].filter(Boolean).join(",");
    const localCount = plan.items.filter((i) => i.local && mediaItemGoes(i, answers)).length;
    const from = plan.pool && totals.estimateMpt > 0 ? `,从${plan.pool.name}扣(现在余额 ${formatPoints(plan.pool.balanceMpt)})` : "";
    const viaCodex = plan.local && localCount > 0
      ? `;其中 ${localCount} ${unit}交给用户电脑上的 Codex 出图,不扣点数(卡上可以改用平台模型,约 ${formatPoints(plan.local.platformMpt ?? 0)})`
      : "";
    const warn = plan.short ? "。用户的点数可能不够,卡上已经提醒" : "";
    const pendingNote = about.pending ? "这几镜还有这一轮暂存的改动:用户要先应用改动,才能确认生成。" : "";
    const reasonNote = reasons.length ? `\n不生成的:\n${reasons.slice(0, 12).map((r) => `- ${r}`).join("\n")}${reasons.length > 12 ? `\n- 另外还有 ${reasons.length - 12} 项` : ""}` : "";
    return {
      card: true,
      output: {
        text: `已向用户出确认卡:${what},${parts};按卡上现在的选择生成 ${totals.count} ${unit},预计约 ${formatPoints(totals.estimateMpt)}${from}${viaCodex}${warn}。${pendingNote}` +
          `用户点确认后在后台生成,进度和结果下一轮开头告诉你;这一轮到此结束,不用再说别的。${reasonNote}`,
        summary: `${what} ${totals.count} ${unit},等你确认`,
        details: { action: proposal },
      },
    };
  }

  /**
   * 逐项预检、估价(出卡和确认时重算共用)。staged:带着暂存改动的作品(出卡时给,配音按它的台词算);
   * 确认时不给,按库里的算(那时改动已经应用,两边一样)。
   */
  async plan(owner: { userId: string; projectId: string; runId: string }, media: "frame" | "video" | "voice", targets: readonly MediaTarget[], staged?: Project, platform = false): Promise<MediaPlan> {
    const rows = await db.select({ slug: cShots.slug, title: cShots.title, doc: cShots.doc, board: cShots.board }).from(cShots)
      .where(and(eq(cShots.projectId, owner.projectId), inArray(cShots.slug, targets.map((t) => t.shotId))));
    const saved = new Map(rows.map((r) => [r.slug, { title: r.title, doc: readShotDoc(r.slug, r) }]));
    return media === "voice" ? this.planVoice(owner, targets, saved, staged) : this.planBoard(owner, media, targets, saved, platform);
  }

  /**
   * 出首帧、视频:画布板批量的预览。platform = 卡上选了「改用平台模型」。
   * 有的拍会交给我的 Codex 出时(第四期),再按平台模型预览一次,记下这几拍改用平台模型时的预估、先扣的额度池和够不够
   */
  private async planBoard(owner: { userId: string; projectId: string; runId: string }, media: "frame" | "video", targets: readonly MediaTarget[], saved: Map<string, { title: string | null; doc: ShotDoc }>, platform: boolean): Promise<MediaPlan> {
    const items: MediaItem[] = [];
    const inDb: Array<{ shotId: string; beatId: string; named: boolean; at: number }> = [];
    const have = targets.some((t) => t.beats.some((b) => !b.named)) ? await this.existing(owner, media) : new Map<string, string>();
    for (const t of targets) {
      const doc = saved.get(t.shotId)?.doc;
      for (const { beatId, named } of t.beats) {
        const index = doc?.beats.findIndex((b) => b.id === beatId) ?? -1;
        if (index < 0) {
          items.push({ shotId: t.shotId, beatId, label: `「${t.title}」的新拍`, category: "blocked", message: STAGED, amount: 0, estimateListMpt: null, estimateMpt: null });
          continue;
        }
        const had = named ? undefined : have.get(beatKey(t.shotId, beatId));
        if (had) {
          items.push({ shotId: t.shotId, beatId, label: `「${t.title}」第 ${index + 1} 拍`, category: "done", message: had, amount: 0, estimateListMpt: null, estimateMpt: null });
          continue;
        }
        inDb.push({ shotId: t.shotId, beatId, named, at: items.length });
        items.push({ shotId: t.shotId, beatId, label: "", category: "blocked", amount: 0, estimateListMpt: null, estimateMpt: null });
      }
    }
    let pool: MediaPlan["pool"] = null;
    let short = false;
    let local: LocalPlan | null = null;
    // 超过一批能做的:不用估价,出卡那里会让模型分几张卡提
    if (inDb.length > BOARD_BATCH_MAX) {
      for (const { at } of inDb) items[at] = { ...items[at]!, category: "go" };
    } else if (inDb.length > 0) {
      const preview = (onPlatform: boolean) => this.board.batch(owned(owner.userId), owner.projectId, {
        idempotencyKey: `assistant-preview-${owner.runId}`.slice(0, 64), kind: media, preview: true, originRunId: owner.runId,
        items: inDb.map(({ shotId, beatId }) => ({ shotId, beatId })), ...(onPlatform ? { platform: true } : {}),
      });
      const summary = await preview(platform);
      if (summary.status !== "summary") throw new Error("预览没有返回汇总");
      summary.items.forEach((s, i) => {
        const at = inDb[i]!.at;
        items[at] = {
          shotId: s.shotId, beatId: s.beatId, label: s.label, ...(inDb[i]!.named ? { named: true } : {}), category: s.category, ...(s.message ? { message: s.message } : {}),
          amount: s.amount, estimateListMpt: s.estimateListMpt, estimateMpt: s.estimateMpt, ...(s.local ? { local: true } : {}),
        };
      });
      const first = summary.pools[0] ?? summary.options[0];
      pool = first ? { name: first.name, balanceMpt: Math.max(0, first.balanceMpt) } : null;
      short = summary.shortMpt > 0;
      if (summary.local) {
        // 改用平台模型时的样子:同一批拍按平台模型再预览一次
        const alt = await preview(true);
        if (alt.status !== "summary") throw new Error("预览没有返回汇总");
        alt.items.forEach((s, i) => {
          const at = inDb[i]!.at;
          if (items[at]!.local) items[at] = { ...items[at]!, platformMpt: s.category === items[at]!.category ? s.estimateMpt : null };
        });
        const altFirst = alt.pools[0] ?? alt.options[0];
        local = {
          device: summary.local.device, online: summary.local.online, platformMpt: alt.totalMpt,
          pool: altFirst ? { name: altFirst.name, balanceMpt: Math.max(0, altFirst.balanceMpt) } : null, short: alt.shortMpt > 0,
        };
      }
    }
    return { items, pool, short, local };
  }

  /** 哪些拍已经有首帧或视频、正在生成(按「画面与视频」页的同一份数据):不点名重出时跳过,卡上写原因 */
  private async existing(owner: { userId: string; projectId: string }, media: "frame" | "video"): Promise<Map<string, string>> {
    const wall = await this.assets.frameWall(owned(owner.userId), owner.projectId);
    return new Map(wall.items.flatMap((i) => {
      const why = media === "frame"
        ? (i.first.kind !== "ai" && i.first.kind !== "none" ? undefined : i.frameUrl ? "已经有首帧" : i.candidates.some((c) => isBusy(c.status)) ? "正在出图" : undefined)
        : i.playing ? "已经有视频" : isBusy(i.video?.status) ? "正在生成" : undefined;
      return why ? [[beatKey(i.shotId, i.beatId), why] as const] : [];
    }));
  }

  /**
   * 定妆照、设定图:每个条目一项,按库里已保存的设定算还缺哪几张,正在出的不重出;怎么出、估价走设定图的同一个方法(ADR-098)。
   * platform = 卡上选了「改用平台模型」;有的会交给我的 Codex 出时,再按平台模型估一次。
   */
  private async planEntities(owner: { userId: string; projectId: string; runId: string }, media: EntityMediaKind, targets: ReadonlyArray<Pick<EntityTarget, "entityId" | "name" | "named">>, platform = false): Promise<MediaPlan> {
    const rows = await db.select({ slug: cCodexEntities.slug, doc: cCodexEntities.doc }).from(cCodexEntities)
      .where(and(eq(cCodexEntities.projectId, owner.projectId), inArray(cCodexEntities.slug, targets.map((t) => t.entityId))));
    const cards = new Map(rows.flatMap((r) => {
      const parsed = EntityCard.safeParse(r.doc);
      return parsed.success ? [[r.slug, parsed.data] as const] : [];
    }));
    const drawing = await codexDrawing(db, owner.projectId);
    const wanted: Array<{ entity: string; slot: string }> = [];
    const items = targets.map((t): MediaItem => {
      const card = cards.get(t.entityId);
      const base = { entityId: t.entityId, ...(t.named ? { named: true } : {}), label: t.name, amount: 0, estimateListMpt: null, estimateMpt: null };
      if (!card) return { ...base, category: "blocked", message: STAGED };
      const missing = slotsToDraw(card, media, t.named);
      if (missing.length === 0) return { ...base, category: "done", message: media === "anchor" ? "已经有定妆照" : "图已经齐了" };
      const slots = t.named ? missing : missing.filter((slot) => !drawing.get(t.entityId)?.has(slot));
      if (slots.length === 0) return { ...base, category: "done", message: "正在出图" };
      for (const slot of slots) wanted.push({ entity: t.entityId, slot });
      const noAnchor = media === "imageset" && card.type === "character" && !card.visual.anchor?.assetId;
      return {
        ...base, slots, category: noAnchor ? "noAnchor" : "go",
        ...(noAnchor ? { message: "还没有定妆照,几张图里可能不像同一个人" } : card.visual.prompt.trim() ? {} : { message: "没写外观描述,按简介和资料画" }),
      };
    });
    if (wanted.length === 0) return { items, pool: null, short: false, local: null };

    const preview = async (onPlatform: boolean) => {
      const res = await this.codexImages.generate(owned(owner.userId), owner.projectId, {
        idempotencyKey: `assistant-preview-${owner.runId}`.slice(0, 64), items: wanted, preview: true, originRunId: owner.runId, noAnchor: "go", ...(onPlatform ? { platform: true } : {}),
      });
      if (res.status !== "summary") throw new Error("预览没有返回汇总");
      return res;
    };
    /** 一个条目的几张合起来:出不了的那几张去掉,估不出价的整项算估不出 */
    const sumOf = (summary: Awaited<ReturnType<typeof preview>>, entityId: string) => {
      const mine = summary.items.filter((i) => i.entity === entityId);
      const ok = mine.filter((i) => !i.problem);
      const total = (key: "estimateMpt" | "estimateListMpt") => (ok.some((i) => i[key] === null) ? null : ok.reduce((n, i) => n + i[key]!, 0));
      return { ok, problem: mine.find((i) => i.problem)?.problem, amount: ok.reduce((n, i) => n + i.amount, 0), estimateMpt: total("estimateMpt"), estimateListMpt: total("estimateListMpt"), local: ok.some((i) => i.local) };
    };
    const summary = await preview(platform);
    const alt = summary.local ? await preview(true) : null;
    const planned = items.map((item): MediaItem => {
      if (!item.slots) return item;
      const sum = sumOf(summary, item.entityId!);
      if (sum.ok.length === 0) {
        const { slots: _s, ...rest } = item;
        return { ...rest, category: "blocked", message: sum.problem ?? "这次出不了" };
      }
      return {
        ...item, slots: sum.ok.map((i) => i.slot), amount: sum.amount, estimateMpt: sum.estimateMpt, estimateListMpt: sum.estimateListMpt,
        ...(sum.local ? { local: true, platformMpt: alt ? sumOf(alt, item.entityId!).estimateMpt : null } : {}),
      };
    });
    const poolOf = (s: typeof summary) => { const first = s.pools[0] ?? s.options[0]; return first ? { name: first.name, balanceMpt: Math.max(0, first.balanceMpt) } : null; };
    return {
      items: planned, pool: poolOf(summary), short: summary.shortMpt > 0,
      local: summary.local && alt ? { device: summary.local.device, online: summary.local.online, platformMpt: alt.totalMpt, pool: poolOf(alt), short: alt.shortMpt > 0 } : null,
    };
  }

  private async planVoice(owner: { userId: string; projectId: string; runId: string }, targets: readonly MediaTarget[], saved: Map<string, { title: string | null; doc: ShotDoc }>, staged?: Project): Promise<MediaPlan> {
    const items: MediaItem[] = [];
    const costs: Array<BatchCost | undefined> = [];
    for (const t of targets) {
      const content = staged?.shots.find((s) => s.id === t.shotId) ?? saved.get(t.shotId)?.doc;
      const where = new Map((content?.beats ?? []).flatMap((b, bi) => b.dialogue.map((l, li) => [l.id, { beatId: b.id, bi, li, line: l }] as const)));
      const ask: Array<{ beatId: string; lineId: string }> = [];
      const at: number[] = [];
      for (const l of t.lines) {
        const hit = saved.has(t.shotId) ? where.get(l.lineId) : undefined;
        if (!hit) {
          items.push({ shotId: t.shotId, beatId: l.beatId, lineId: l.lineId, label: `「${t.title}」的新台词`, category: "noVoice", message: STAGED, amount: 0, estimateListMpt: null, estimateMpt: null });
          costs.push(undefined);
          continue;
        }
        const label = `「${t.title}」第 ${hit.bi + 1} 拍第 ${hit.li + 1} 句`;
        const text = clip(hit.line.text, 40);
        if (!l.named && hit.line.voice && hit.line.voice.text === hit.line.text) {
          items.push({ shotId: t.shotId, beatId: hit.beatId, lineId: l.lineId, label, text, category: "done", message: "已经配好", amount: 0, estimateListMpt: null, estimateMpt: null });
          costs.push(undefined);
          continue;
        }
        ask.push({ beatId: hit.beatId, lineId: l.lineId });
        at.push(items.length);
        items.push({ shotId: t.shotId, beatId: hit.beatId, lineId: l.lineId, label, text, ...(l.named ? { named: true } : {}), category: "go", amount: 0, estimateListMpt: null, estimateMpt: null });
        costs.push(undefined);
      }
      if (ask.length === 0) continue;
      const stagedShot = staged?.shots.find((s) => s.id === t.shotId);
      const plans = await this.assets.planVoices(owned(owner.userId), owner.projectId, t.shotId, ask, stagedShot ? { content: stagedShot } : {});
      plans.forEach((p, i) => {
        const k = at[i]!;
        if (p.problem) {
          items[k] = { ...items[k]!, category: "noVoice", message: p.problem };
          return;
        }
        // 卡上写台词的字数;估价按渠道的计费字符数(汉字算 2 个)
        items[k] = { ...items[k]!, amount: [...(p.text ?? "")].length };
        costs[k] = { kind: "audio", skill: VOICE_SKILL, amount: 1, characters: speechBillingChars(p.text ?? "") };
      });
    }
    const summary = costs.some(Boolean) ? await summarizeCosts(owner.userId, costs, undefined, "assistant") : null;
    if (summary) summary.items.forEach((s, i) => {
      if (costs[i]) items[i] = { ...items[i]!, estimateListMpt: s.estimateListMpt, estimateMpt: s.estimateMpt };
    });
    const first = summary?.pools[0] ?? summary?.options[0];
    return { items, pool: first ? { name: first.name, balanceMpt: Math.max(0, first.balanceMpt) } : null, short: (summary?.shortMpt ?? 0) > 0, local: null };
  }

  // ---------- 确认 ----------

  /**
   * 确认前的检查,返回确认时的回答:要选的项选了;这几镜在这个对话里没有没应用的改动;按最新内容重算,和卡上一致。
   * proposedBy:出这张卡的那一轮(重算时估价按小秘书发起的挑池顺序)。
   */
  async checkConfirm(owner: { userId: string; projectId: string; threadId: string }, proposal: MediaProposal, chosen: MediaAnswers | undefined, proposedBy: string, route?: "platform"): Promise<MediaAnswers> {
    const answers: MediaAnswers = { ...proposal.answers, ...(chosen ?? {}) };
    if (mediaAsks(proposal.items).includes("prefer") && !answers.prefer) {
      throw new BadRequestException("有的拍首尾帧和参考图都接了:先在卡上选用哪边,再确认");
    }
    const [waiting] = await db.select().from(cAssistantChangesets)
      .where(and(eq(cAssistantChangesets.threadId, owner.threadId), eq(cAssistantChangesets.status, "pending"))).limit(1);
    const staged = waiting ? stagedForMedia(stagedOf(waiting)) : null;
    const { media } = proposal;
    if (isEntityMedia(media)) {
      if (staged && (staged.style || proposal.entities?.some((e) => staged.entities.has(e.id)))) {
        throw new ConflictException("这几个条目或画风还有小秘书改了但还没应用的内容:先在改动卡片上应用或放弃,再确认生成");
      }
      const fresh = await this.planEntities({ userId: owner.userId, projectId: owner.projectId, runId: proposedBy }, media, proposal.items.map((i) => ({ entityId: i.entityId!, name: i.label, named: i.named === true })), route === "platform");
      if (!fresh.items.every((it, i) => (route === "platform" ? samePlatformItem(it, proposal.items[i]!) : sameItem(it, proposal.items[i]!)))) throw new ConflictException("设定或图在出卡之后变了,这张卡不能用了:跟小秘书说一声,让她按最新内容重新出一张");
      return answers;
    }
    if (staged && proposal.shots.some((s) => staged.shots.has(s.id))) throw new ConflictException("这几镜还有小秘书改了但还没应用的内容:先在改动卡片上应用或放弃,再确认生成");
    const targets: MediaTarget[] = proposal.shots.map((s) => {
      const mine = proposal.items.filter((i) => i.shotId === s.id);
      return {
        shotId: s.id, title: s.title,
        beats: [...new Map(mine.map((i) => [i.beatId!, { beatId: i.beatId!, named: i.named === true }])).values()],
        lines: mine.flatMap((i) => (i.lineId ? [{ beatId: i.beatId!, lineId: i.lineId, named: i.named === true }] : [])),
      };
    });
    // 选了「改用平台模型」时按平台模型重算,和卡上各项改用平台模型时的预估比
    const platform = route === "platform";
    const fresh = await this.plan({ userId: owner.userId, projectId: owner.projectId, runId: proposedBy }, media, targets, undefined, platform);
    const same = fresh.items.length === proposal.items.length &&
      fresh.items.every((it, i) => (platform ? samePlatformItem(it, proposal.items[i]!) : sameItem(it, proposal.items[i]!)));
    if (!same) throw new ConflictException("分镜内容在出卡之后变了,这张卡不能用了:跟小秘书说一声,让她按最新内容重新出一张");
    return answers;
  }

  // ---------- 受理 ----------

  /**
   * 动作轮里受理:出首帧、视频整批受理(画布板批量,幂等键由运行 id 推出);配音逐镜受理,一镜受理不了的记下原因,
   * 一镜都没受理成才算失败。受理的任务记在这一轮名下(来源 assistant)。
   */
  async accept(run: CAssistantRunRow, record: ActionRecord, proposal: MediaProposal): Promise<ActionRecord> {
    const answers = record.answers ?? proposal.answers;
    const owner = owned(run.userId);
    const projectId = run.projectId!;
    const candidates = proposal.items.filter((i) => POSSIBLE.includes(i.category));
    // 跳过的只算本来要出、这次没出的;已经有的不算
    const notSent = proposal.items.filter((i) => !POSSIBLE.includes(i.category) && i.category !== "done").length;
    if (isEntityMedia(proposal.media)) {
      const going = candidates.filter((i) => mediaItemGoes(i, answers));
      const made = going.length === 0 ? null : await this.codexImages.generate(owner, projectId, {
        idempotencyKey: `assistant-${run.id}`, originRunId: run.id, noAnchor: "go", ...(record.route === "platform" ? { platform: true } : {}),
        items: going.flatMap((i) => i.slots!.map((slot) => ({ entity: i.entityId!, slot }))),
      });
      if (made && made.status !== "accepted") throw new Error("这一批没有受理");
      return { ...record, answers, assets: made?.assetIds ?? [], skipped: notSent + candidates.length - going.length, notices: made?.skipped.map((x) => x.reason) ?? [] };
    }
    if (proposal.media !== "voice") {
      const res = await this.board.batch(owner, projectId, {
        idempotencyKey: `assistant-${run.id}`, kind: proposal.media, answers, originRunId: run.id,
        items: candidates.map((i) => ({ shotId: i.shotId!, beatId: i.beatId! })), ...(record.route === "platform" ? { platform: true } : {}),
      });
      if (res.status !== "accepted") throw new Error(res.shortMpt > 0 ? "额度池的点数不够,这一批没有受理" : "首尾帧和参考图用哪边没有选");
      return { ...record, answers, assets: res.assetIds, skipped: notSent + res.skipped.length, notices: res.notices.slice(0, 20) };
    }
    const voices: VoiceFollow[] = [];
    const notices: string[] = [];
    for (const shot of proposal.shots) {
      const lines = candidates.filter((i) => i.shotId === shot.id && i.lineId).map((i) => ({ beatId: i.beatId!, lineId: i.lineId! }));
      if (lines.length === 0) continue;
      try {
        const r = await this.assets.generateVoices(owner, projectId, shot.id, lines, { originRunId: run.id });
        for (const a of r.accepted) voices.push({ assetId: a.assetId, shotId: shot.id, beatId: a.beatId, lineId: a.lineId, text: a.text, state: "pending" });
      } catch (err) {
        notices.push(`「${shot.title}」没有受理:${err instanceof Error ? err.message : String(err)}`);
      }
    }
    if (voices.length === 0 && notices.length > 0) throw new Error(notices.join(";"));
    return { ...record, answers, assets: voices.map((v) => v.assetId), voices, skipped: notSent + (candidates.length - voices.length), notices };
  }

  // ---------- 进度与写回 ----------

  /** 受理之后各任务现在的状态;配音以写回为准(生成好了还没写回的算在生成中) */
  async progress(record: ActionRecord): Promise<MediaProgress | null> {
    const ids = record.assets ?? [];
    if (record.kind !== "media_generate" || ids.length === 0) return null;
    if (record.voices) {
      const count = (s: VoiceFollow["state"]) => record.voices!.filter((v) => v.state === s).length;
      return { ready: count("written") + count("changed"), failed: count("failed"), pending: count("pending"), written: count("written"), changed: count("changed") };
    }
    const rows = await db.select({ status: cAssets.status }).from(cAssets).where(inArray(cAssets.id, ids));
    const ready = rows.filter((r) => r.status === "ready").length;
    const failed = rows.filter((r) => r.status === "failed").length + (ids.length - rows.length);
    return { ready, failed, pending: ids.length - ready - failed, written: 0, changed: 0 };
  }

  /**
   * 配音的服务端写回:找出小秘书受理、还没写回的配音,生成好的收进作品,按台词 id 找到这一句,原文没变才经分镜操作服务写进去;
   * 台词改了、不在了的标 changed(音频留在素材里);生成失败或等太久的标 failed。可以重复调,已经处理过的不再动。
   */
  async followVoices(): Promise<number> {
    const runs = await db.select().from(cAssistantRuns).where(and(
      sql`${cAssistantRuns.action}->>'kind' = 'media_generate'`,
      sql`${cAssistantRuns.action}->'voices' @> '[{"state":"pending"}]'::jsonb`,
    ));
    let changed = 0;
    for (const run of runs) {
      try {
        changed += await this.followRun(run);
      } catch (err) {
        log.warn(`小秘书配音写回失败: ${err instanceof Error ? err.message : String(err)}`, { runId: run.id });
      }
    }
    return changed;
  }

  private async followRun(run: CAssistantRunRow): Promise<number> {
    const voices = ((run.action as ActionRecord).voices ?? []).filter((v) => v.state === "pending");
    const rows = await db.select({ id: cAssets.id, status: cAssets.status }).from(cAssets).where(inArray(cAssets.id, voices.map((v) => v.assetId)));
    const status = new Map(rows.map((r) => [r.id, r.status]));
    const expired = Date.now() - run.createdAt.getTime() > VOICE_FOLLOW_MS;
    const outcome = new Map<string, VoiceFollow["state"]>();
    for (const v of voices) {
      const s = status.get(v.assetId);
      if (s === "failed" || s === undefined) { outcome.set(v.assetId, "failed"); continue; }
      if (s !== "ready") { if (expired) outcome.set(v.assetId, "failed"); continue; }
      outcome.set(v.assetId, await this.writeBack(run, v));
    }
    if (outcome.size === 0) return 0;
    // 只改这几句的状态(别的进程同时在写也不会覆盖掉)
    await db.transaction(async (tx) => {
      const [row] = await tx.select({ action: cAssistantRuns.action }).from(cAssistantRuns).where(eq(cAssistantRuns.id, run.id)).for("update");
      const record = row?.action as ActionRecord | null;
      if (!record?.voices) return;
      const next = record.voices.map((v) => (v.state === "pending" && outcome.has(v.assetId) ? { ...v, state: outcome.get(v.assetId)! } : v));
      await tx.update(cAssistantRuns).set({ action: { ...record, voices: next } }).where(eq(cAssistantRuns.id, run.id));
    });
    return outcome.size;
  }

  /** 写回一句:收进作品,台词还在、原文没变才写;已经是这段音频的算写过了 */
  private async writeBack(run: CAssistantRunRow, v: VoiceFollow): Promise<VoiceFollow["state"]> {
    const projectId = run.projectId!;
    await this.assets.adopt(owned(run.userId), projectId, v.assetId);
    return db.transaction(async (tx) => {
      // 和应用改动、批量生成一样先锁作品再锁分镜
      await tx.select({ id: cProjects.id }).from(cProjects).where(eq(cProjects.id, projectId)).for("update");
      const repo = new ProjectsRepository(tx as unknown as typeof db, true);
      const row = await repo.lockShotRow(projectId, v.shotId);
      if (!row) return "changed";
      const doc = readShotDoc(v.shotId, row);
      const beat = doc.beats.find((b) => b.dialogue.some((l) => l.id === v.lineId));
      const line = beat?.dialogue.find((l) => l.id === v.lineId);
      if (!beat || !line || line.text !== v.text) return "changed";
      if (line.voice?.asset.assetId === v.assetId) return "written";
      const op = setOp(doc, { kind: "line", beat: beat.id, line: v.lineId }, "voice", { asset: { assetId: v.assetId }, text: v.text });
      if (!op) return "changed";
      const r = await applyShotOps(repo, { projectId, slug: v.shotId, userId: run.userId, ops: [op], restorePoint: "idle" });
      return r.outcomes.every((o) => o.status === "applied") ? "written" : "changed";
    });
  }
}

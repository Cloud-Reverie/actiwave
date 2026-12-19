/**
 * 小秘书的 skill_draft(ADR-088):调现有的起草技能出稿。认目标、把稿子拼成操作在 @actiwave/assistant 的 draft-tools 里,
 * 这里只负责调技能和查花费。
 * - 视频提示词按工作副本里的这一版分镜写(PromptWriteService.draftBeatPrompt),图鉴资料、结局、章节结算走 DraftsService;
 * - 费用来源记 assistant、记在这一轮名下(创作池先扣,不够再扣秘书池),计入这一轮的花费上限;
 * - 一次写几拍提示词时,后面的拍出错就留下已经写好的,告诉模型哪一拍没写成。
 */
import { Injectable } from "@nestjs/common";
import { and, eq, ne, sql } from "drizzle-orm";
import { shotDocOf, type DraftRequest, type DraftResult, type EditState } from "@actiwave/assistant";
import { cAiLedger } from "@actiwave/db";
import { db } from "../../infra/db/client";
import { DraftsService } from "../drafts/drafts.service";
import { PromptWriteService } from "../projects/prompt-write";

/** 对话本身的技能(runner.ts 的 ASSISTANT_SKILL;这里不引 runner,免得循环引用) */
const CHAT_SKILL = "assistant.chat";

export interface DraftOwner {
  userId: string;
  projectId: string;
  runId: string;
  signal?: AbortSignal;
}

@Injectable()
export class AssistantDrafts {
  constructor(
    private readonly drafts: DraftsService,
    private readonly prompts: PromptWriteService,
  ) {}

  /** 调技能出稿;warning 是部分没写成时要告诉模型的话 */
  async run(owner: DraftOwner, request: DraftRequest, state: EditState): Promise<{ result: DraftResult; warning?: string }> {
    const user = { id: owner.userId };
    const by = { runId: owner.runId, ...(owner.signal ? { signal: owner.signal } : {}) };
    switch (request.kind) {
      case "video_prompt": {
        const prompts: Extract<DraftResult, { kind: "video_prompt" }>["prompts"] = [];
        for (const [i, beat] of request.beats.entries()) {
          const doc = shotDocOf(state.work, request.shot);
          if (!doc) throw new Error("这一镜已经不在了");
          try {
            const { value } = await this.prompts.draftBeatPrompt({ ...owner }, doc, beat, { ...(request.note ? { note: request.note } : {}), polish: request.polish });
            prompts.push({ beat, value });
          } catch (err) {
            if (!prompts.length || owner.signal?.aborted) throw err;
            const why = err instanceof Error ? err.message : String(err);
            return { result: { kind: "video_prompt", prompts }, warning: `第 ${i + 1} 拍起没写成(${why}),已写好的 ${prompts.length} 拍照常暂存。` };
          }
        }
        return { result: { kind: "video_prompt", prompts } };
      }
      case "codex_entry": {
        const d = await this.drafts.codexEntry(user, owner.projectId, { slug: request.entity, current: request.current }, by);
        return { result: { kind: "codex_entry", title: d.title, intro: d.intro, bio: d.bio } };
      }
      case "ending_hint": {
        const d = await this.drafts.endingHint(user, owner.projectId, { shot: request.shot, ...(request.storyline ? { storyline: request.storyline } : {}) }, by);
        return { result: { kind: "ending_hint", hint: d.hint, hintShot: d.hintShot, tone: d.tone } };
      }
      case "ending_echoes": {
        const d = await this.drafts.echoes(user, owner.projectId, { shot: request.shot, ...(request.storyline ? { storyline: request.storyline } : {}) }, by);
        return { result: { kind: "ending_echoes", echoes: d.echoes } };
      }
      case "chapter_recap": {
        const d = await this.drafts.recap(user, owner.projectId, { chapter: request.chapter }, by);
        return { result: { kind: "chapter_recap", recap: { event: d.event, quotes: d.quotes } } };
      }
    }
  }

  /** 这一轮记在名下的起草费用(对话本身之外的技能):点数(实扣,没结算的按标价)和成本 */
  async spent(runId: string): Promise<{ mpt: number; milli: number }> {
    const [row] = await db.select({
      mpt: sql<string>`coalesce(sum(coalesce(${cAiLedger.chargedMpt}, ${cAiLedger.listMpt}, 0)), 0)`,
      milli: sql<string>`coalesce(sum(coalesce(${cAiLedger.costMilli}, 0)), 0)`,
    }).from(cAiLedger).where(and(eq(cAiLedger.origin, "assistant"), eq(cAiLedger.originRef, runId), ne(cAiLedger.skill, CHAT_SKILL)));
    return { mpt: Number(row?.mpt ?? 0), milli: Number(row?.milli ?? 0) };
  }
}

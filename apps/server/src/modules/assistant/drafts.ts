/**
 * 小秘书的 skill_draft(ADR-088):调现有的起草技能出稿。认目标、把稿子拼成操作在 @actiwave/assistant 的 draft-tools 里,
 * 这里只负责调技能和查花费。
 * - 视频提示词和 AI 图片节点的画面提示词按工作副本里的这一版分镜写(PromptWriteService.draftPrompt),图鉴资料、结局、章节结算走 DraftsService;
 * - 费用来源记 assistant、记在这一轮名下(创作池先扣,不够再扣秘书池),计入这一轮的花费上限;
 * - 一次写几拍(几个节点)提示词时,后面的出错就留下已经写好的,告诉模型哪一个没写成。
 */
import { Injectable } from "@nestjs/common";
import { and, eq, notInArray, sql } from "drizzle-orm";
import { shotDocOf, type DraftRequest, type DraftResult, type EditState } from "@actiwave/assistant";
import { cAiLedger } from "@actiwave/db";
import type { GenPrompt } from "@actiwave/dsl";
import { db } from "../../infra/db/client";
import { DraftsService } from "../drafts/drafts.service";
import { PromptWriteService } from "../projects/prompt-write";
import { ASSISTANT_SKILL, ASSISTANT_UTIL_SKILL } from "./metering";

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
      case "video_prompt":
      case "image_prompt": {
        const targets = request.kind === "video_prompt"
          ? request.beats.map((beatId) => ({ kind: "beat" as const, beatId }))
          : request.nodes.map((nodeId) => ({ kind: "node" as const, nodeId }));
        const values: GenPrompt[] = [];
        const done = (): DraftResult => request.kind === "video_prompt"
          ? { kind: "video_prompt", prompts: values.map((value, i) => ({ beat: request.beats[i]!, value })) }
          : { kind: "image_prompt", prompts: values.map((value, i) => ({ node: request.nodes[i]!, value })) };
        const unit = request.kind === "video_prompt" ? "拍" : "个节点";
        for (const [i, to] of targets.entries()) {
          const doc = shotDocOf(state.work, request.shot);
          if (!doc) throw new Error("这一镜已经不在了");
          try {
            const { value } = await this.prompts.draftPrompt({ ...owner }, doc, to, { ...(request.note ? { note: request.note } : {}), polish: request.polish });
            values.push(value);
          } catch (err) {
            if (!values.length || owner.signal?.aborted) throw err;
            const why = err instanceof Error ? err.message : String(err);
            return { result: done(), warning: `第 ${i + 1} ${unit}起没写成(${why}),已写好的 ${values.length} ${unit}照常暂存。` };
          }
        }
        return { result: done() };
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

  /** 这一轮记在名下的起草费用(对话和整理对话之外的技能):点数(实扣,没结算的按标价)和成本 */
  async spent(runId: string): Promise<{ mpt: number; milli: number }> {
    const [row] = await db.select({
      mpt: sql<string>`coalesce(sum(coalesce(${cAiLedger.chargedMpt}, ${cAiLedger.listMpt}, 0)), 0)`,
      milli: sql<string>`coalesce(sum(coalesce(${cAiLedger.costMilli}, 0)), 0)`,
    }).from(cAiLedger).where(and(eq(cAiLedger.origin, "assistant"), eq(cAiLedger.originRef, runId), notInArray(cAiLedger.skill, [ASSISTANT_SKILL, ASSISTANT_UTIL_SKILL])));
    return { mpt: Number(row?.mpt ?? 0), milli: Number(row?.milli ?? 0) };
  }
}

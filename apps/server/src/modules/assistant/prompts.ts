/**
 * 批量写视频提示词(prompts_write,ADR-096)的出卡和执行。
 * - 出卡:要写哪几拍由 @actiwave/assistant 的 resolvePromptTargets 按工作副本算(这一轮暂存的改动也算在内),按每拍一次调用估点数;
 * - 确认后几拍一起写(和网页「AI 写」同一个技能、模型和字数上限),写好的暂存进改动卡片,用户应用才进作品;
 * - 卡和执行之间内容可能变了:写之前再看一眼,拍不在了、用户自己写好了的跳过;
 * - 停止、部署打断、点数用完、连着出错都会停下,写好的留在改动卡片里;再提一次只写剩下的。
 */
import { HttpException, Injectable } from "@nestjs/common";
import {
  promptDraftRequest, promptStillWanted, resolvePromptTargets, shotDocOf, stageDraft, toolError, ToolInputError,
  type ActionRecord, type EditState, type PromptsProposal, type PromptsWriteArgs, type ToolOutput,
} from "@actiwave/assistant";
import { formatPoints } from "@actiwave/db/price";
import type { CAssistantRunRow } from "@actiwave/db";
import { log } from "../../common/log";
import { PROMPT_WRITE_INPUT_TOKENS, PROMPT_WRITE_OUTPUT_TOKENS } from "../llm/llm.service";
import { PromptWriteService } from "../projects/prompt-write";
import { ChatPricing, priceText } from "./chat-price";

/** 几拍一起写 */
const PARALLEL = 3;
/** 连着几拍没写成就停下(渠道出了毛病时不逐拍试完) */
const MAX_FAILS = 3;
/** 隔多久把写好的存一次(每拍都存的话,整批改动要重算很多遍) */
const SAVE_EVERY_MS = 8_000;

/** 这个对话的工作副本:状态和落库(save 只存;publish 存完把改动卡片推给界面) */
export interface PromptEdit {
  state: EditState;
  save(): Promise<void>;
  publish(): Promise<void>;
}

export interface PromptRunContext {
  signal: AbortSignal;
  edit: PromptEdit;
  /** 记进度、推给界面 */
  save(record: ActionRecord): Promise<void>;
}

/** 点数用完、平台暂停生成:后面的拍也一样,不用再试 */
const outOfPoints = (err: unknown) => err instanceof HttpException && ["credits", "fuse"].includes((err.getResponse() as { code?: string }).code ?? "");

@Injectable()
export class PromptActions {
  constructor(
    private readonly prompts: PromptWriteService,
    private readonly pricing: ChatPricing,
  ) {}

  async propose(owner: { userId: string; projectId: string; runId: string }, state: EditState, args: PromptsWriteArgs): Promise<{ output: ToolOutput; card: boolean }> {
    let targets;
    try {
      targets = resolvePromptTargets(state, args);
    } catch (err) {
      if (err instanceof ToolInputError) return { output: toolError(err.message), card: false };
      throw err;
    }
    const { shots, beats, own, fresh } = targets;
    const kept = [own ? `${own} 拍是用户自己写的` : "", fresh ? `${fresh} 拍 AI 写过、还对得上剧本` : ""].filter(Boolean).join(",");
    if (!beats.length) {
      return { card: false, output: { text: `没有要写的拍:${kept},不用再写。用户要全部重写就带上 redo=true。`, summary: "视频提示词都有了" } };
    }
    let modelKey: string | undefined;
    try {
      modelKey = await this.prompts.workModel(owner);
    } catch (err) {
      return { output: toolError(err instanceof Error ? err.message : String(err)), card: false };
    }
    const price = await this.pricing.price(owner, "shot.beat.videoprompt", "写提示词",
      beats.map(() => ({ inputTokens: PROMPT_WRITE_INPUT_TOKENS, outputTokens: PROMPT_WRITE_OUTPUT_TOKENS })), modelKey);
    if ("error" in price) return { output: toolError(price.error), card: false };
    const proposal: PromptsProposal = { kind: "prompts_write", shots, beats, own, fresh, ...(args.note ? { note: args.note } : {}), count: beats.length, ...price };
    const { from, warn } = priceText(price, "写");
    const of = (why: PromptsProposal["beats"][number]["why"]) => beats.filter((b) => b.why === why).length;
    const parts = [
      of("none") ? `${of("none")} 拍还没有` : "", of("stale") ? `${of("stale")} 拍 AI 写过、之后剧本改了` : "", of("redo") ? `${of("redo")} 拍重写` : "",
    ].filter(Boolean).join(",");
    return {
      card: true,
      output: {
        text: `已向用户出确认卡:写 ${beats.length} 拍的视频提示词(${parts}),预计约 ${formatPoints(price.estimateMpt)}${from}${warn}。${kept ? `不动的:${kept}。` : ""}` +
          "用户点确认后开始写,写好的放进改动卡片等用户应用,结果下一轮开头告诉你;这一轮到此结束,不用再说别的。",
        summary: `写 ${beats.length} 拍的视频提示词,等你确认`,
        details: { action: proposal },
      },
    };
  }

  /** 执行动作轮。一拍都没写成就抛出原因(这一轮记为出错);写成了一部分的照常结束,记下还剩几拍和为什么停 */
  async execute(run: CAssistantRunRow, record: ActionRecord, proposal: PromptsProposal, ctx: PromptRunContext): Promise<ActionRecord> {
    const { edit } = ctx;
    const owner = { userId: run.userId, projectId: run.projectId!, runId: run.id, signal: ctx.signal };
    const queue = [...proposal.beats];
    let current: ActionRecord = { ...record, total: queue.length, done: 0, remaining: queue.length, skipped: 0 };
    await ctx.save(current);
    let fails = 0;
    let stop: string | undefined;
    let lastError: unknown;
    let savedAt = Date.now();
    let unsaved = false;
    const settle = (patch: Partial<ActionRecord>) => {
      current = { ...current, ...patch };
      current.remaining = current.total! - current.done! - current.skipped!;
    };
    const work = async () => {
      for (;;) {
        const beat = ctx.signal.aborted || stop ? undefined : queue.shift();
        if (!beat) return;
        const doc = shotDocOf(edit.state.work, beat.shotId);
        if (!doc || !promptStillWanted(edit.state, beat)) {
          settle({ skipped: current.skipped! + 1 });
          continue;
        }
        try {
          const { value } = await this.prompts.draftPrompt(owner, doc, { kind: "beat", beatId: beat.beatId }, {
            ...(proposal.note ? { note: proposal.note } : {}), ...(record.route === "platform" ? { platform: true } : {}),
          });
          // 到下一个 await 之前没有别的拍插进来:取现在的状态、暂存、放回去是一步
          edit.state = stageDraft(promptDraftRequest(beat, proposal.note), { kind: "video_prompt", prompts: [{ beat: beat.beatId, value }] }, edit.state).state;
          unsaved = true;
          fails = 0;
          settle({ done: current.done! + 1 });
        } catch (err) {
          if (ctx.signal.aborted) return;
          lastError = err;
          fails++;
          log.warn(`小秘书批量写提示词:一拍没写成: ${err instanceof Error ? err.message : String(err)}`, { runId: run.id, shot: beat.shotId, beat: beat.beatId });
          if (outOfPoints(err) || fails >= MAX_FAILS) stop = err instanceof Error ? err.message : String(err);
          continue;
        }
        if (unsaved && Date.now() - savedAt > SAVE_EVERY_MS) {
          savedAt = Date.now();
          unsaved = false;
          await edit.save();
        }
        await ctx.save(current);
      }
    };
    try {
      await Promise.all(Array.from({ length: PARALLEL }, work));
    } finally {
      // 停止、出错时写好的也留下
      if (current.done) await edit.publish();
    }
    if (!current.done && !ctx.signal.aborted && lastError) throw lastError;
    if (current.remaining && !ctx.signal.aborted) settle({ stopped: (stop ?? (lastError instanceof Error ? lastError.message : "模型没有写出内容")).slice(0, 300) });
    await ctx.save(current);
    return current;
  }
}

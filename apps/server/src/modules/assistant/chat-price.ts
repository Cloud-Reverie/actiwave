/**
 * 批量调文本技能的确认卡估多少点(ADR-088、ADR-096):补翻和批量写提示词共用。
 * 按技能现在的默认模型(或作品选的模型)估每次调用,照小秘书发起的挑池顺序逐次挑额度池。
 * 这个对话用我的 Codex 时(ADR-092 第四期)交给创作者电脑做,卡上是 0 点,平台模型的预估留给「改用平台模型」;
 * 选了我的 Codex 却用不了时不出卡(不换平台模型),把原因告诉模型。
 */
import { Injectable } from "@nestjs/common";
import type { LocalPlan } from "@actiwave/assistant";
import { quote } from "@actiwave/db/budget";
import { CODEX_ONLINE_MS } from "@actiwave/db/codex-link";
import { pickPool } from "@actiwave/db/credits";
import { discounted, formatPoints } from "@actiwave/db/price";
import { db } from "../../infra/db/client";
import { CodexLinkService } from "../codex-link/codex-link.service";
import { CREATOR_LOCAL, LOCAL_TEXT_MODEL } from "../codex-link/local-text";
import { LlmService } from "../llm/llm.service";

/** 一次调用大约多少 token */
export interface ChatCallSize { inputTokens: number; outputTokens: number }

/** 确认卡上的点数一栏(补翻、写提示词的卡同一套字段) */
export interface ChatPrice {
  estimateMpt: number;
  pool: { name: string; balanceMpt: number } | null;
  short: boolean;
  local?: LocalPlan;
}

@Injectable()
export class ChatPricing {
  constructor(
    private readonly llm: LlmService,
    private readonly codexLink: CodexLinkService,
  ) {}

  /** what:技能给用户看的名字;modelKey:作品自己选的模型 */
  async price(owner: { userId: string; runId?: string }, skill: string, what: string, calls: readonly ChatCallSize[], modelKey?: string): Promise<ChatPrice | { error: string }> {
    const off = (err: unknown) => ({ error: `${what}暂时用不了:${err instanceof Error ? err.message : String(err)}` });
    let candidate;
    try {
      [candidate] = await this.llm.chatCandidates(skill, modelKey && modelKey !== LOCAL_TEXT_MODEL ? { modelKey } : {});
    } catch (err) {
      return off(err);
    }
    if (!candidate) return { error: `${what}还没配置模型,现在做不了。` };
    let viaCodex = false;
    if (owner.runId) {
      try {
        const [mine] = await this.llm.chatCandidates(skill, { userId: owner.userId, origin: "assistant", originRef: owner.runId, ...(modelKey ? { modelKey } : {}) });
        viaCodex = mine?.context.protocol === CREATOR_LOCAL;
      } catch (err) {
        return off(err);
      }
    }
    const { context, modelKey: key } = candidate;
    const modelDiscountPermille = context.discountPermille ?? 1000;
    const priced = await db.transaction(async (tx) => {
      const pending = new Map<string, number>();
      let total = 0;
      let short = false;
      let first: { name: string; balanceMpt: number } | null = null;
      for (const c of calls) {
        const listMpt = quote(context, "chat", { inputBytes: c.inputTokens, maxTokens: c.outputTokens }).listMpt;
        const pick = await pickPool(tx, { userId: owner.userId, initiator: "assistant", skill, modelKey: key, listMpt, modelDiscountPermille, pending });
        if (!pick.picked) {
          short = true;
          total += discounted(listMpt, modelDiscountPermille, pick.eligible[0]?.pool.discountPermille ?? 1000, pick.planDiscountPermille);
          first ??= pick.eligible[0] ? { name: pick.eligible[0].type.name, balanceMpt: Math.max(0, pick.eligible[0].balanceMpt) } : null;
          continue;
        }
        const o = pick.picked.option;
        first ??= { name: o.type.name, balanceMpt: o.balanceMpt };
        pending.set(o.pool.id, (pending.get(o.pool.id) ?? 0) + pick.picked.chargeMpt);
        total += pick.picked.chargeMpt;
      }
      return { total, short, first };
    });
    if (!viaCodex) return { estimateMpt: priced.total, pool: priced.first, short: priced.short };
    const device = await this.codexLink.device(owner.userId);
    return {
      estimateMpt: 0, pool: null, short: false,
      local: {
        device: device?.name ?? null, online: !!device && Date.now() - device.lastSeenAt.getTime() < CODEX_ONLINE_MS,
        platformMpt: priced.total, pool: priced.first, short: priced.short,
      },
    };
  }
}

/** 出卡之后告诉模型的点数那半句。verb:交给我的 Codex 做什么(译、写) */
export function priceText(p: ChatPrice, verb: string): { from: string; warn: string } {
  if (p.local) return { from: `,交给用户电脑上的 Codex ${verb},不扣点数(卡上可以改用平台模型,约 ${formatPoints(p.local.platformMpt ?? 0)})`, warn: "" };
  return {
    from: p.pool ? `,从${p.pool.name}扣(现在余额 ${formatPoints(p.pool.balanceMpt)})` : "",
    warn: p.short ? "。用户的点数可能不够,卡上已经提醒" : "",
  };
}

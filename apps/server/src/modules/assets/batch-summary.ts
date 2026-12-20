/**
 * 批量生成的点数汇总(ADR-085;小秘书的生成确认卡也用它,ADR-089):画布板批量出首帧、出视频,和对白配音共用。
 */
import { quote, resolveGenerationContext } from "@actiwave/db/budget";
import { pickPool, type PoolOption } from "@actiwave/db/credits";
import { discounted } from "@actiwave/db/price";
import type { GenerationContext } from "@actiwave/db";
import { db } from "../../infra/db/client";

/** 估价要的东西:出几张图、几秒视频,或几个字的配音 */
export type BatchCost =
  | { kind: "image"; skill: string; modelKey?: string; amount: number; count: number; local?: boolean }
  | { kind: "video"; skill: string; modelKey?: string; amount: number; durationSec: number; resolution?: string }
  | { kind: "audio"; skill: string; modelKey?: string; amount: number; characters: number };

/**
 * 批量确认的点数汇总(ADR-085):按受理时的售价估每一拍(配音是每一句),再照受理的规则逐次挑额度池(发起方的挑池顺序;一笔不拆,
 * 一个池子不够了后面的换下一个;指定了额度池就只用它)。一拍出几张图就是几次调用,各挑各的。
 * 返回每拍的标价和折后点数、预计扣哪种额度池,按额度池分组的合计,放不下的还差多少点,以及能选的额度池。
 */
export async function summarizeCosts(userId: string, costs: Array<BatchCost | undefined>, poolTypeId?: string, initiator: "manual" | "assistant" = "manual") {
  return db.transaction(async (tx) => {
    const contexts = new Map<string, GenerationContext | null>();
    const pending = new Map<string, number>();
    const groups = new Map<string, { id: string; name: string; beats: number; amount: number; listMpt: number; chargeMpt: number; balanceMpt: number; discountPermille: number }>();
    const options = new Map<string, { id: string; name: string; balanceMpt: number; discountPermille: number }>();
    const seenPools = new Set<string>();
    const items: Array<{ estimateListMpt: number | null; estimateMpt: number | null; pool: { id: string; name: string } | null; local?: boolean }> = [];
    let shortMpt = 0, totalMpt = 0, totalListMpt = 0;
    const offer = (o: PoolOption) => {
      const g = options.get(o.pool.poolTypeId) ?? { id: o.pool.poolTypeId, name: o.type.name, balanceMpt: 0, discountPermille: o.pool.discountPermille };
      if (!seenPools.has(`opt:${o.pool.id}`)) { seenPools.add(`opt:${o.pool.id}`); g.balanceMpt += Math.max(0, o.balanceMpt); }
      options.set(o.pool.poolTypeId, g);
    };
    for (const c of costs) {
      if (!c) { items.push({ estimateListMpt: null, estimateMpt: null, pool: null }); continue; }
      // 在创作者自己电脑上出的(我的 Codex,ADR-092):不扣点数,不挑额度池
      if (c.kind === "image" && c.local) { items.push({ estimateListMpt: 0, estimateMpt: 0, pool: null, local: true }); continue; }
      const key = `${c.kind}:${c.skill}:${c.modelKey ?? ""}`;
      if (!contexts.has(key)) {
        try { contexts.set(key, (await resolveGenerationContext(tx, c.skill, c.kind, c.modelKey)).context); } catch { contexts.set(key, null); }
      }
      const context = contexts.get(key);
      let listMpt: number;
      try {
        if (!context) throw new Error("没有可用模型");
        listMpt = c.kind === "image" ? quote(context, "image").listMpt
          : c.kind === "audio" ? quote(context, "audio", { inputBytes: 0, characters: c.characters }).listMpt
          : quote(context, "video", { inputBytes: 0, video: { durationSec: c.durationSec, ...(c.resolution ? { resolution: c.resolution } : {}) } }).listMpt;
      } catch { items.push({ estimateListMpt: null, estimateMpt: null, pool: null }); continue; }
      const calls = c.kind === "image" ? c.count : 1;
      const modelDiscountPermille = context!.discountPermille ?? 1000;
      let charge = 0, first: { id: string; name: string } | null = null;
      const counted = new Set<string>();
      for (let i = 0; i < calls; i++) {
        const pick = await pickPool(tx, { userId, initiator, skill: c.skill, modelKey: context!.modelKey, listMpt, modelDiscountPermille,
          poolTypeId, pending });
        for (const o of pick.eligible) offer(o);
        if (!pick.picked) {
          const need = discounted(listMpt, modelDiscountPermille, pick.eligible[0]?.pool.discountPermille ?? 1000, pick.planDiscountPermille);
          charge += need; shortMpt += need;
          continue;
        }
        const o = pick.picked.option;
        pending.set(o.pool.id, (pending.get(o.pool.id) ?? 0) + pick.picked.chargeMpt);
        charge += pick.picked.chargeMpt;
        first ??= { id: o.pool.poolTypeId, name: o.type.name };
        const g = groups.get(o.pool.poolTypeId) ?? { id: o.pool.poolTypeId, name: o.type.name, beats: 0, amount: 0, listMpt: 0, chargeMpt: 0, balanceMpt: 0,
          discountPermille: o.pool.discountPermille };
        if (!seenPools.has(o.pool.id)) { seenPools.add(o.pool.id); g.balanceMpt += o.balanceMpt; }
        if (!counted.has(o.pool.poolTypeId)) { counted.add(o.pool.poolTypeId); g.beats += 1; }
        g.amount += c.kind === "image" ? 1 : c.amount;
        g.listMpt += listMpt; g.chargeMpt += pick.picked.chargeMpt;
        groups.set(o.pool.poolTypeId, g);
      }
      items.push({ estimateListMpt: listMpt * calls, estimateMpt: charge, pool: first });
      totalMpt += charge; totalListMpt += listMpt * calls;
    }
    return { items, pools: [...groups.values()], totalMpt, totalListMpt, shortMpt, options: [...options.values()] };
  });
}

/**
 * agent 侧用量记账(ADR-041):图/视频按次计费的调用此前完全不记流水(成本黑洞)。
 * 与 server 的 LlmService.recordUsage 同语义:单价按模型名快照查,查不到记 0 留痕;
 * 失败静默(旁路,不影响任务主流程)。按成功次数记:图组按成功槽位数、视频按 1 次。
 */
import { eq } from "drizzle-orm";
import { cLlmModels, cLlmUsage, cProjects } from "@actiwave/db";
import type { ActiwaveDb } from "@actiwave/db/node";
import { log } from "../log";

export async function recordPerCallUsage(
  db: ActiwaveDb,
  input: {
    projectId: string;
    skill: string;
    model: string;
    units: number;
    kind: "image" | "call";
  },
): Promise<void> {
  try {
    const [project] = await db
      .select({ ownerId: cProjects.ownerId })
      .from(cProjects)
      .where(eq(cProjects.id, input.projectId))
      .limit(1);
    const [modelRow] = await db
      .select({
        price: input.kind === "image" ? cLlmModels.pricePerImageMilli : cLlmModels.pricePerCallMilli,
      })
      .from(cLlmModels)
      .where(eq(cLlmModels.model, input.model))
      .limit(1);
    const costMilli = input.units * (modelRow?.price ?? 0);
    await db.insert(cLlmUsage).values({
      userId: project?.ownerId ?? null,
      projectId: input.projectId,
      skill: input.skill,
      model: input.model,
      promptTokens: 0,
      completionTokens: 0,
      costMilli,
    });
  } catch (err) {
    log.warn(`用量记账失败(旁路,不影响任务)`, {
      projectId: input.projectId,
      skill: input.skill,
      err: err instanceof Error ? err.message : String(err),
    });
  }
}

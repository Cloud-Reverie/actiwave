/** 测试里模拟 agent 出好一张图:走真的执行更新(结算、登记文件、先出好的自动用上都在里面),图片任务不真的跑模型 */
import { createHash, randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { cGenerationExecutions } from "@actiwave/db";
import type { ActiwaveDb } from "@actiwave/db/node";
import { claimExecution, updateExecution } from "@actiwave/db/jobs";

const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==", "base64");

export async function finishImage(db: ActiwaveDb, storage: { put: (key: string, body: Uint8Array) => Promise<unknown> }, assetId: string, error?: string): Promise<void> {
  const [run] = await db.select({ id: cGenerationExecutions.id }).from(cGenerationExecutions).where(eq(cGenerationExecutions.assetId, assetId));
  const claimed = await claimExecution(db, run!.id);
  if (!claimed) throw new Error("执行记录没领到");
  const storageKey = `blobs/${randomUUID()}.png`;
  if (!error) await storage.put(storageKey, PNG);
  const done = await updateExecution(db, run!.id, claimed.leaseToken!, error
    ? { status: "failed", error, leaseExpiresAt: null }
    : { status: "succeeded", error: null, leaseExpiresAt: null, result: { url: "", ext: "png", storageKey, size: PNG.byteLength, sha256: createHash("sha256").update(PNG).digest("hex") } });
  if (!done) throw new Error("执行记录没更新");
}

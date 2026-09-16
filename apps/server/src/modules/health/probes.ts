/**
 * 依赖探针(ADR-041):DB / 队列 / 存储三探针,health/deep 端点与
 * monitor 快照共用。探针各自独立计时、互不影响;超时即判失败。
 */
import { sql } from "drizzle-orm";
import { db } from "../../infra/db/client";
import { storage } from "../../infra/storage";

/** 单项探针结果(形状对齐 @actiwave/api DependencyProbe) */
export interface ProbeResult {
  name: "database" | "queue" | "storage";
  ok: boolean;
  latencyMs: number;
}

const PROBE_TIMEOUT_MS = 3_000;

async function timed(fn: () => Promise<void>): Promise<{ ok: boolean; latencyMs: number }> {
  const started = Date.now();
  try {
    await Promise.race([
      fn(),
      new Promise<never>((_, reject) =>
        setTimeout(() => reject(new Error("探针超时")), PROBE_TIMEOUT_MS).unref?.(),
      ),
    ]);
    return { ok: true, latencyMs: Date.now() - started };
  } catch {
    return { ok: false, latencyMs: Date.now() - started };
  }
}

/** 三探针并行执行;storage 探针写→读→删一个临时文件(验可写性,不留残留) */
export async function probeDependencies(): Promise<ProbeResult[]> {
  const key = "_health/probe.txt";
  const [database, queue, store] = await Promise.all([
    timed(async () => {
      await db.execute(sql`select 1`);
    }),
    timed(async () => {
      await db.execute(sql`select version from pgboss.version limit 1`);
    }),
    timed(async () => {
      await storage.put(key, new TextEncoder().encode("ok"));
      const back = await storage.get(key);
      if (new TextDecoder().decode(back) !== "ok") throw new Error("存储回读不一致");
      await storage.delete(key);
    }),
  ]);
  return [
    { name: "database", ...database },
    { name: "queue", ...queue },
    { name: "storage", ...store },
  ];
}

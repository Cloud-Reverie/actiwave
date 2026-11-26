/**
 * 任务排队位置与预计时间(整改计划阶段 4,报告 11)的纯计算部分:不碰数据库,便于单测。
 * 只是估算:按同类任务的全平台排队顺序数「前面还有几个」,用最近完成任务的实际生成耗时(中位数)
 * 和 agent 的并发数推算。没有历史数据时只给位置,不给时间。
 */

export interface ActiveTask {
  id: string;
  kind: string;
  status: "pending" | "generating";
  createdAt: Date;
  /** 开始生成的时间(首次提交渠道);排队中为 null */
  startedAt: Date | null;
}

export interface QueueEstimate {
  /** 前面还有几个同类任务(含正在生成的);生成中为 0 */
  ahead: number;
  /** 预计还要多少秒完成;没有历史数据或已超出常规耗时时为 null */
  etaSec: number | null;
}

/** 中位数;空数组为 null */
export function median(values: number[]): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2;
}

/**
 * @param active   全平台排队中与生成中的任务
 * @param serviceSec 各类任务单个的常规生成耗时(秒)
 * @param workers  各类任务的并发数(agent 配置;缺省 1)
 */
export function estimateQueue(
  active: ActiveTask[],
  serviceSec: Partial<Record<string, number | null>>,
  workers: Partial<Record<string, number>>,
  now: Date,
): Map<string, QueueEstimate> {
  const out = new Map<string, QueueEstimate>();
  const byKind = new Map<string, ActiveTask[]>();
  for (const t of active) byKind.set(t.kind, [...(byKind.get(t.kind) ?? []), t]);
  for (const [kind, tasks] of byKind) {
    const service = serviceSec[kind] ?? null;
    const n = Math.max(1, workers[kind] ?? 1);
    const running = tasks.filter((t) => t.status === "generating");
    // 正在生成的还剩多久:常规耗时减已用时;已经超出的不再给时间
    const remaining = running.map((t) => {
      if (service === null) return null;
      const elapsed = (now.getTime() - (t.startedAt ?? t.createdAt).getTime()) / 1000;
      return service - elapsed > 0 ? Math.round(service - elapsed) : null;
    });
    running.forEach((t, i) => out.set(t.id, { ahead: 0, etaSec: remaining[i] ?? null }));
    const queued = tasks.filter((t) => t.status === "pending").sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime());
    queued.forEach((t, i) => {
      const ahead = running.length + i;
      // 前面 ahead 个按 n 路并行消化,轮到自己再加一个常规耗时
      const etaSec = service === null ? null : Math.round((Math.floor(ahead / n) + 1) * service);
      out.set(t.id, { ahead, etaSec });
    });
  }
  return out;
}

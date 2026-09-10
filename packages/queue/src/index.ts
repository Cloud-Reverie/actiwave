/**
 * @actiwave/queue:任务队列封装(ADR-019 / docs/agents.md §2)。
 * server(入队)与 agent(消费)共用;pg-boss(Postgres)是当前实现,
 * QueueAdapter 形状保业务——将来换 BullMQ/独立中间件不动两端。
 * job 契约(p名/payload 形状)在此单源:改 payload 必须两端同改。
 */
import PgBoss from "pg-boss";

// ---------- job 契约 ----------

export interface JobSpec<T> {
  /** 队列名(点分命名空间,如 asset.generate) */
  name: string;
  /** payload 类型(文档作用:消费方与入队方共享同一形状) */
  readonly __data?: T;
}

/** 资产生成:agent 拿 assetId 从 DB 读输入(prompt/skill 等),DB 单源不随 job 传业务数据 */
export interface AssetGenerateJobData {
  assetId: string;
}
export const assetGenerateJob: JobSpec<AssetGenerateJobData> = {
  name: "asset.generate",
};

/** 视频生成(ADR-027):两段式(提交/轮询同一 topic),job 同样只传 assetId;
 *  轮询等待靠 send 的 delaySec 自我再投递,不占死 worker */
export interface AssetVideoJobData {
  assetId: string;
}
export const assetVideoJob: JobSpec<AssetVideoJobData> = {
  name: "asset.video",
};

/** Mac 应用导出(ADR-034 构建域):builder worker 消费。
 *  拿 jobId 从 DB 读导出任务行(项目/版本/状态),bundle 从发布快照取,DB 单源。 */
export interface ExportMacAppJobData {
  jobId: string;
}
export const exportMacAppJob: JobSpec<ExportMacAppJobData> = {
  name: "export.macos-app",
};

/** 现有全部 job(入队侧按需引用;worker 启动时逐个注册) */
export const JOB_SPECS = [assetGenerateJob, assetVideoJob, exportMacAppJob] as const;

// ---------- 适配器 ----------

export interface QueueAdapter {
  start(): Promise<void>;
  /** 优雅退出:不取新任务,在途任务等待完成 */
  stop(): Promise<void>;
  /** 声明队列(v10 必须:未 createQueue 的队列 send 静默返回 null 不落库)。幂等,已存在视为成功 */
  ensure(spec: JobSpec<object>): Promise<void>;
  send<T extends object>(spec: JobSpec<T>, data: T, opts?: { delaySec?: number }): Promise<string | null>;
  /** 消费(batchSize=1 逐条);handler 抛错 → job 标记 failed(MVP 无自动重试,业务层自管状态) */
  on<T extends object>(spec: JobSpec<T>, handler: (data: T) => Promise<void>): Promise<void>;
  /** 抢占式取一批任务(builder 远程模式:server 从队列捞出交给远程构建机);返回即标记 active,handler 完成/失败需业务层自管 */
  fetch<T extends object>(spec: JobSpec<T>, opts?: { batchSize?: number }): Promise<{ data: T }[]>;
}

export function createQueue(connectionString: string): QueueAdapter {
  const boss = new PgBoss({ connectionString, max: 10 });
  return {
    async start() {
      await boss.start();
    },
    async stop() {
      // graceful: 停止取新任务并等在途完成(超时则强制)
      await boss.stop({ graceful: true, timeout: 30 });
    },
    async ensure(spec: JobSpec<object>): Promise<void> {
      // v10 对未声明队列 send 静默返回 null(实测),不抛错——必须在两端启动时 createQueue
      await boss.createQueue(spec.name).catch(() => undefined);
    },
    async send<T extends object>(spec: JobSpec<T>, data: T, opts?: { delaySec?: number }): Promise<string | null> {
      // pg-boss v10 的延迟投递是 startAfter(秒);第三参必传(类型上不接受 undefined)
      return boss.send(spec.name, data, opts?.delaySec ? { startAfter: opts.delaySec } : {});
    },
    // 实现侧必须自带泛型签名:上下文类型化的方法表达式里显式类型参数不在作用域
    async on<T extends object>(spec: JobSpec<T>, handler: (data: T) => Promise<void>): Promise<void> {
      await boss.work<T>(
        spec.name,
        { batchSize: 1, pollingIntervalSeconds: 2 },
        async (jobs) => {
          for (const job of jobs) {
            await handler(job.data);
          }
        },
      );
    },
    async fetch<T extends object>(spec: JobSpec<T>, opts?: { batchSize?: number }): Promise<{ data: T }[]> {
      const jobs = await boss.fetch<T>(spec.name, { batchSize: opts?.batchSize ?? 1 });
      return (jobs ?? []).map((j) => ({ data: j.data }));
    },
  };
}

export { PgBoss };

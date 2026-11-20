/**
 * @actiwave/queue:任务队列封装(ADR-019;现状见 docs/architecture/generation.md)。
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

/** 电脑端导出(ADR-034 构建域 + ADR-047):builder worker 消费,Mac 与 Windows 共用一条队列,
 *  目标形态读任务行 target。拿 jobId 从 DB 读导出任务行(项目/版本/状态/目标),bundle 从发布快照取。
 *  队列名沿用 "export.macos-app"(早期只有 Mac),避免升级时丢弃在途任务。 */
export interface ExportDesktopAppJobData {
  jobId: string;
}
export const exportDesktopAppJob: JobSpec<ExportDesktopAppJobData> = {
  name: "export.macos-app",
};
/** @deprecated 旧名,等同 exportDesktopAppJob */
export const exportMacAppJob = exportDesktopAppJob;
export type ExportMacAppJobData = ExportDesktopAppJobData;

/** 现有全部 job(入队侧按需引用;worker 启动时逐个注册) */
export const JOB_SPECS = [assetGenerateJob, assetVideoJob, exportDesktopAppJob] as const;

/** 必须由当前业务事务的连接实现,不可回退到全局连接池。 */
export type QueueTransaction = PgBoss.Db;

// ---------- 适配器 ----------

/** 与业务租约(2/3 分钟)、10 秒心跳/恢复扫描、容器停机宽限配套。 */
export const QUEUE_JOB_EXPIRATION_SECONDS = 15 * 60;
export const QUEUE_STOP_TIMEOUT_MS = 30_000;

export interface QueueAdapter {
  start(): Promise<void>;
  /** 优雅退出:不取新任务,在途任务等待完成 */
  stop(): Promise<void>;
  /** 声明队列(v10 必须:未 createQueue 的队列 send 静默返回 null 不落库)。幂等,已存在视为成功 */
  ensure(spec: JobSpec<object>): Promise<void>;
  /**
   * 入队;opts.id 用业务主键当 boss job id(如 c_export_jobs.id)——
   * 交产物端只知业务 id,凭它 complete,免存 boss id 映射。
   */
  send<T extends object>(
    spec: JobSpec<T>,
    data: T,
    opts?: { delaySec?: number; id?: string; db?: QueueTransaction },
  ): Promise<string | null>;
  /**
   * 消费(batchSize=1 逐条);handler 抛错 → job 标记 failed(MVP 无自动重试,业务层自管状态)。
   * teamSize=并行消费组数(ADR-041 并发控制:图 2 / 视频 1),缺省 1(串行)。
   */
  on<T extends object>(spec: JobSpec<T>, handler: (data: T) => Promise<void>, opts?: { teamSize?: number }): Promise<void>;
  /**
   * 抢占式取一批任务(builder 远程模式:server 从队列捞出交给远程构建机);返回即标记 active。
   * 必须由业务层在终态时 complete(id),否则 boss job 过期会反复重投(重跑已完成的构建)。
   */
  fetch<T extends object>(spec: JobSpec<T>, opts?: { batchSize?: number }): Promise<{ id: string; data: T }[]>;
  /** 检查指定投递是否仍能由队列处理,恢复时使用持有业务行锁的事务。 */
  jobState(spec: JobSpec<object>, id: string, db: QueueTransaction): Promise<PgBoss.JobWithMetadata['state'] | null>;
  /** 标记 boss job 完成(fetch 抢占式的收尾;幂等清理重投用) */
  complete(spec: JobSpec<object>, id: string): Promise<void>;
}

export function createQueue(connectionString: string): QueueAdapter {
  const boss = new PgBoss({ connectionString, max: 10 });
  return {
    async start() {
      await boss.start();
    },
    async stop() {
      // graceful: 停止取新任务并等在途完成(超时则强制)
      await boss.stop({ graceful: true, timeout: QUEUE_STOP_TIMEOUT_MS });
    },
    async ensure(spec: JobSpec<object>): Promise<void> {
      // v10 对未声明队列 send 静默返回 null(实测),不抛错——必须在两端启动时 createQueue
      await boss.createQueue(spec.name);
    },
    async send<T extends object>(
      spec: JobSpec<T>,
      data: T,
      opts?: { delaySec?: number; id?: string; db?: QueueTransaction },
    ): Promise<string | null> {
      // pg-boss v10 的延迟投递是 startAfter(秒);第三参必传(类型上不接受 undefined)
      const options: PgBoss.SendOptions = { expireInSeconds: QUEUE_JOB_EXPIRATION_SECONDS, retryLimit: 0,
        ...(opts?.delaySec ? { startAfter: opts.delaySec } : {}) };
      if (opts?.id) options.id = opts.id;
      if (opts?.db) options.db = opts.db;
      return boss.send(spec.name, data, options);
    },
    // 实现侧必须自带泛型签名:上下文类型化的方法表达式里显式类型参数不在作用域
    async on<T extends object>(spec: JobSpec<T>, handler: (data: T) => Promise<void>, opts?: { teamSize?: number }): Promise<void> {
      // v10 无 teamSize:并发=注册 N 个同队列 worker(官方 scaling 方式)
      const workers = Math.max(1, opts?.teamSize ?? 1);
      await Promise.all(
        Array.from({ length: workers }, () => boss.work<T>(
        spec.name,
        { batchSize: 1, pollingIntervalSeconds: 2 },
        async (jobs) => {
          for (const job of jobs) {
            await handler(job.data);
          }
        },
        )),
      );
    },
    async fetch<T extends object>(spec: JobSpec<T>, opts?: { batchSize?: number }): Promise<{ id: string; data: T }[]> {
      const jobs = await boss.fetch<T>(spec.name, { batchSize: opts?.batchSize ?? 1 });
      return (jobs ?? []).map((j) => ({ id: j.id, data: j.data }));
    },
    async jobState(spec, id, db) {
      const job = await boss.getJobById(spec.name, id, { db, includeArchive: false });
      return job?.state ?? null;
    },
    async complete(spec: JobSpec<object>, id: string): Promise<void> {
      await boss.complete(spec.name, id);
    },
  };
}

export { PgBoss };

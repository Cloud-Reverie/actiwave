/**
 * server 侧队列连接(ADR-019):入队是 server 在任务链里的唯一职责(生成在 agent)。
 * 模块级单例(与 infra/db/client 同风格,进程一份);生命周期挂 Nest:
 * onApplicationBootstrap 连 Postgres 起队列,onApplicationShutdown 优雅退出。
 */
import { Injectable, type OnApplicationBootstrap, type OnApplicationShutdown } from "@nestjs/common";
import { createQueue, JOB_SPECS, type QueueAdapter } from "@actiwave/queue";
import { env } from "../config";

export const queue: QueueAdapter = createQueue(env.DATABASE_URL);

@Injectable()
export class QueueLifecycle implements OnApplicationBootstrap, OnApplicationShutdown {
  async onApplicationBootstrap(): Promise<void> {
    await queue.start();
    // 声明全部队列(v10:未 createQueue 的队列 send 静默返回 null)
    for (const spec of JOB_SPECS) {
      await queue.ensure(spec);
    }
  }

  async onApplicationShutdown(): Promise<void> {
    // 停机不抛:优雅退出失败也别挡住其余 shutdown 钩子
    await queue.stop().catch(() => undefined);
  }
}

import { Module } from "@nestjs/common";
import { LoggerModule } from "nestjs-pino";
import { env } from "../../config";
import { QueueLifecycle } from "../../infra/queue";
import { AssistantCoreModule } from "./assistant-core.module";
import { AssistantWorker } from "./worker";

/**
 * 小秘书 worker 进程的根模块(ADR-090,入口 dist/worker.js):只装循环用到的服务,不起 HTTP、不装别的模块的后台任务。
 * 生成任务的队列(媒体生成卡受理时入队)照样要连。
 */
@Module({
  imports: [
    LoggerModule.forRoot({ pinoHttp: { level: env.LOG_LEVEL, customProps: () => ({ service: "actiwave-assistant" }) } }),
    AssistantCoreModule,
  ],
  providers: [AssistantWorker, QueueLifecycle],
})
export class AssistantWorkerModule {}

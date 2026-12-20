import { Module } from "@nestjs/common";
import { postgresClient } from "../../infra/db/client";
import { env } from "../../config";
import { AssistantAdminController, AssistantController } from "./assistant.controller";
import { AssistantService } from "./assistant.service";
import { AssistantAudit } from "./audit";
import { AssistantCoreModule } from "./assistant-core.module";
import { AssistantExecutor, LocalAssistantExecutor, QueueAssistantExecutor } from "./executor";
import { CANCEL_CHANNEL, EVENTS_CHANNEL, notify, readEvents, RUNS_CHANNEL } from "./event-log";
import { AssistantRunner } from "./runner";
import { AssistantHomeService } from "./home";
import { AssistantPersonasService } from "./personas";

/**
 * 小秘书的对话接口(ADR-086)。循环在哪里跑看 ASSISTANT_EXECUTION(ADR-090):
 * worker 形态下这里只排队(运行记录 + 通知)、从事件表读事件;inline 形态下循环跑在这个进程里。
 */
@Module({
  imports: [AssistantCoreModule],
  controllers: [AssistantController, AssistantAdminController],
  providers: [
    AssistantService,
    AssistantAudit,
    AssistantHomeService,
    AssistantPersonasService,
    {
      provide: AssistantExecutor,
      useFactory: (runner: AssistantRunner) =>
        env.ASSISTANT_EXECUTION === "worker"
          ? new QueueAssistantExecutor({
            readEvents,
            notify: (channel, runId) => notify(channel === "runs" ? RUNS_CHANNEL : CANCEL_CHANNEL, runId),
            listenEvents: (onRunId) => postgresClient.listen(EVENTS_CHANNEL, (payload) => onRunId(payload)),
          })
          : new LocalAssistantExecutor((runId, ctx) => runner.run(runId, ctx)),
      inject: [AssistantRunner],
    },
  ],
})
export class AssistantModule {}

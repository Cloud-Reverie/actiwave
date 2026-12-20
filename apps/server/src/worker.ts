import "./worker-env";
import "reflect-metadata";
import { NestFactory } from "@nestjs/core";
import { Logger } from "nestjs-pino";
import { logger } from "./common/log";
import { AssistantWorkerModule } from "./modules/assistant/assistant-worker.module";

/**
 * 小秘书 worker 进程(ADR-090):同一份 server 代码、同一个镜像,命令换成 node dist/worker.js。
 * 不监听端口;SIGTERM 时先让手上的轮次在这一步结束后让出,再退出(见 AssistantWorker)。
 */
async function bootstrap(): Promise<void> {
  const app = await NestFactory.createApplicationContext(AssistantWorkerModule, { bufferLogs: true });
  app.useLogger(app.get(Logger));
  app.enableShutdownHooks();
  logger.info("assistant worker started");
}

void bootstrap();

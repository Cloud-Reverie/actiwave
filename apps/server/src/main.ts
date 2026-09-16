import "reflect-metadata";
import { NestFactory } from "@nestjs/core";
import { FastifyAdapter, NestFastifyApplication } from "@nestjs/platform-fastify";
import { randomUUID } from "node:crypto";
import { Logger } from "nestjs-pino";
import { AppModule } from "./app.module";
import { configureApp } from "./app.setup";
import { logger } from "./common/log";

async function bootstrap(): Promise<void> {
  const app = await NestFactory.create<NestFastifyApplication>(
    AppModule,
    // reqId 单源(ADR-041):Fastify 原生 genReqId(尊重入站 x-request-id),后续
    // nestjs-pino 日志/ALS 上下文/响应头回写全部读 req.id
    new FastifyAdapter({
      genReqId: (req: { headers: Record<string, unknown> }) => {
        const incoming = req.headers["x-request-id"];
        return typeof incoming === "string" && incoming ? incoming : randomUUID();
      },
    }),
    { bufferLogs: true },
  );
  // pino 日志(ADR-041):请求日志 + Nest Logger 统一 JSON 输出,配置在 AppModule LoggerModule
  app.useLogger(app.get(Logger));
  configureApp(app);
  // SIGTERM 优雅停机:走各 provider 的 shutdown 钩子(队列等待在途任务完成)
  app.enableShutdownHooks();
  const port = Number(process.env.PORT ?? 3001);
  await app.listen(port, "0.0.0.0");
  logger.info(`listening on :${port}`);
}

void bootstrap();

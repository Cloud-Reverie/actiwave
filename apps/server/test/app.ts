import { FastifyAdapter, type NestFastifyApplication } from "@nestjs/platform-fastify";
import { NestFactory } from "@nestjs/core";
import { Module, type INestApplicationContext } from "@nestjs/common";
import { AppModule } from "../src/app.module";
import { configureApp } from "../src/app.setup";
import { env } from "../src/config";
import { AssistantCoreModule } from "../src/modules/assistant/assistant-core.module";
import { AssistantWorker } from "../src/modules/assistant/worker";

/** 小秘书 worker 形态的测试(ASSISTANT_EXECUTION=worker):同一个进程里另起 worker(不另连生成队列,测试应用已经连了) */
@Module({ imports: [AssistantCoreModule], providers: [AssistantWorker] })
class TestAssistantWorkerModule {}

/** onRoute 钩子收集的实际业务路由(供文档漂移检查等测试比对) */
export const collectedRoutes: Array<{ method: string; url: string }> = [];

/** 构建不监听端口的测试应用,用 fastify inject 发请求;配置与 main.ts 一致 */
export async function createTestApp(): Promise<NestFastifyApplication> {
  const adapter = new FastifyAdapter();
  collectedRoutes.length = 0;
  adapter.getInstance().addHook("onRoute", (route) => {
    const method = String(route.method ?? "");
    // HEAD/OPTIONS 为框架自动派生,不属于业务接口面
    if (method && method !== "HEAD" && method !== "OPTIONS") {
      collectedRoutes.push({ method, url: route.url });
    }
  });
  const app = await NestFactory.create<NestFastifyApplication>(
    AppModule,
    adapter,
    { logger: false },
  );
  configureApp(app);
  await app.init();
  if (env.ASSISTANT_EXECUTION === "worker") {
    await startAssistantWorker();
    const close = app.close.bind(app);
    app.close = async () => {
      await assistantWorker?.close();
      assistantWorker = null;
      await close();
    };
  }
  return app;
}

/** worker 形态的测试里正在跑的 worker(测试模拟部署:关掉它、再起一个) */
export let assistantWorker: INestApplicationContext | null = null;

/** 起一个 worker(wait 为 false 时不等它开放,测内容迁移没开放的情形) */
export async function startAssistantWorker(wait = true): Promise<INestApplicationContext> {
  const worker = await NestFactory.createApplicationContext(TestAssistantWorkerModule, { logger: false });
  await worker.init();
  if (wait) await worker.get(AssistantWorker).ready;
  assistantWorker = worker;
  return worker;
}

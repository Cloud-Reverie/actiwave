import { FastifyAdapter, type NestFastifyApplication } from "@nestjs/platform-fastify";
import { NestFactory } from "@nestjs/core";
import { AppModule } from "../src/app.module";
import { configureApp } from "../src/app.setup";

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
  return app;
}

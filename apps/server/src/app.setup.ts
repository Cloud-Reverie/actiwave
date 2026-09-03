import type { NestFastifyApplication } from "@nestjs/platform-fastify";

/** 应用级配置:main.ts 与测试共用,保证行为一致 */
export function configureApp(app: NestFastifyApplication): void {
  app.enableCors();
  // 生产经 nginx 反代挂 /api 前缀,与本地保持同一路径结构
  app.setGlobalPrefix("api");
}

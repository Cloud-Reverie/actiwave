import multipart from "@fastify/multipart";
import type { NestFastifyApplication } from "@nestjs/platform-fastify";

/** 上传单文件上限(multipart 层;AssetsService.UPLOAD_RULES 的逐类型上限不高于它) */
export const UPLOAD_SIZE_LIMIT = 10 * 1024 * 1024;

/** 应用级配置:main.ts 与测试共用,保证行为一致 */
export function configureApp(app: NestFastifyApplication): void {
  app.enableCors();
  // 上传(ADR-025):multipart 解析在 controller 手动 req.files(),Nest 侧无管道
  app.register(multipart, {
    limits: { fileSize: UPLOAD_SIZE_LIMIT, files: 10 },
  });
  // 生产经 nginx 反代挂 /api 前缀,与本地保持同一路径结构
  app.setGlobalPrefix("api");
}

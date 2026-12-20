import multipart from "@fastify/multipart";
import { randomUUID } from "node:crypto";
import type { NestFastifyApplication } from "@nestjs/platform-fastify";
import { AllExceptionsFilter } from "./common/filters/all-exceptions.filter";
import { requestContext } from "./common/log";
import { env } from "./config";
import { isHealthPath, serverContentGate, UPGRADING_CODE } from "./infra/content-gate";

/** 上传单文件上限(multipart 层;AssetsService.UPLOAD_RULES 的逐类型上限不高于它) */
export const UPLOAD_SIZE_LIMIT = 80 * 1024 * 1024; // 拍视频 80MB(ADR-050);图片在 service 按 10MB 拒
/** 本机连接器交回的一张图最大多少(超过的由 Fastify 直接回 413;service 里还会按 IMAGE_MAX_BYTES 再看一次) */
const CODEX_IMAGE_BODY_LIMIT = 26 * 1024 * 1024;

/** 应用级配置:main.ts 与测试共用,保证行为一致 */
export function configureApp(app: NestFastifyApplication): void {
  // CORS(ADR-041):allowlist 收紧——dev rewrites 与 prod nginx 实际都是同源,
  // 这里只为防「第三方页面借用户浏览器跨域调 API」;空列表=完全不注册跨域
  if (env.CORS_ORIGINS.length > 0) {
    // App 端会用 PUT/PATCH/DELETE(云存档、屏蔽、注销),@fastify/cors 默认只放行 GET/HEAD/POST
    app.enableCors({ origin: env.CORS_ORIGINS, credentials: false, methods: ["GET", "HEAD", "POST", "PUT", "PATCH", "DELETE"] });
  }
  // 上传(ADR-025):multipart 解析在 controller 手动 req.files(),Nest 侧无管道
  app.register(multipart, {
    limits: { fileSize: UPLOAD_SIZE_LIMIT, files: 10 },
  });
  // 生产经 nginx 反代挂 /api 前缀,与本地保持同一路径结构
  app.setGlobalPrefix("api");
  // 全局异常过滤器(ADR-041):统一错误形状,5xx 留痕不外泄堆栈
  app.useGlobalFilters(new AllExceptionsFilter());
  // 响应回写 reqId(ADR-041):客户端/日志互相对照
  const fastify = app.getHttpAdapter().getInstance();
  // 本机连接器交回的图片(ADR-092 第三期):请求体就是图片字节,只有 /api/codex-link/jobs/:id/image 用
  fastify.addContentTypeParser(["image/png", "image/jpeg", "image/webp"], { parseAs: "buffer", bodyLimit: CODEX_IMAGE_BODY_LIMIT },
    (_req, body, done) => done(null, body));
  fastify.addHook("onRequest", (req, reply, done) => {
    reply.header("x-request-id", req.id);
    done();
  });
  // 内容迁移闸门(ADR-079):开放之前只放健康检查,其余回 503 + code "upgrading"(SSE 推送、导出服务的远程接口同样挡住)
  fastify.addHook("onRequest", async (req, reply) => {
    if (serverContentGate.isKnownOpen || isHealthPath(req.url)) return;
    if (await serverContentGate.check()) return;
    // async 钩子里提前回应:返回 reply,Fastify 就不再往下走
    return reply
      .code(503)
      .header("content-type", "application/json; charset=utf-8")
      .header("retry-after", "10")
      .send({ code: UPGRADING_CODE, message: "正在升级,请稍后再试" });
  });
  // reqId 上下文贯穿(ADR-041):Fastify genReqId 已把 req.id 归一,
  // 此中间件把后续整条挂起链路包进 ALS,业务 log.* 自动携带
  // 请求头 x-ai-route: platform = 网页的「改用平台模型」(ADR-092):这次文字调用、这次重试的出图不走创作者本机
  app.use((req: { id?: unknown; headers?: Record<string, unknown> }, _res: unknown, next: () => void) => {
    const id = req.id;
    requestContext.run(
      { reqId: typeof id === "string" && id ? id : randomUUID(), ...(req.headers?.["x-ai-route"] === "platform" ? { aiRoute: "platform" as const } : {}) },
      next,
    );
  });
}

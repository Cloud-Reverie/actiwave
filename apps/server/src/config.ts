import { resolve } from "node:path";
/**
 * 环境配置:启动时读 .env(存在则),开发默认值保证 `pnpm dev` 开箱即跑;
 * zod 全量校验(ADR-041),失败时一次性报全所有问题再退出(不再一个一个炸)。
 */
import { z } from "zod";

try {
  process.loadEnvFile?.();
} catch {
  // 无 .env 文件时使用默认值
}

const isProduction = process.env.NODE_ENV === "production";

const EnvSchema = z.object({
  NODE_ENV: z.enum(["development", "production", "test"]).default("development"),
  PORT: z.coerce.number().int().positive().default(3001),
  DATABASE_URL: z.string().min(1),
  JWT_SECRET: z.string().min(1),
  JWT_EXPIRES_IN: z.string().default("7d"),
  /** 生产必填:LLM 渠道密钥加密根钥(compose 侧同强制的运行值校验) */
  APP_SECRET: z.string().min(1).optional(),
  /** API 文档(/api/docs):开发默认开,生产默认关,可用 env 显式覆盖 */
  API_DOCS_ENABLED: z.string().optional(),
  /** builder 构建机鉴权 token(ADR-034 远程模式;无则 builder 端点 401) */
  BUILDER_TOKEN: z.string().optional(),
  /** 服务监控(ADR-036):实例标识(同宿主多容器时区分部署) */
  SERVICE_INSTANCE: z.string().default("default"),
  /** 服务监控:web 探活地址(生产=compose 内网服务名,本地=localhost) */
  WEB_PROBE_URL: z
    .string()
    .default(isProduction ? "http://web:3002" : "http://localhost:3002"),
  /** CORS allowlist,逗号分隔(ADR-041:dev/prod 分环境;空=不注册跨域) */
  CORS_ORIGINS: z.string().optional(),
  /**
   * 自助开通创作者的邀请码,逗号分隔;"*"=不要邀请码、任何人可开通。
   * 未设置时:开发/测试默认开放,生产默认关闭(只能由管理员在后台授予 creator)。
   */
  CREATOR_INVITE_CODES: z.string().optional(),
  /** 播放器网页字体源文件目录(A3b):镜像构建时下载到 /opt/fonts;本地开发指到下载好的目录,缺文件时发布跳过字体 */
  PLAYER_FONT_DIR: z.string().default("/opt/fonts"),
  /** 纹样包位图素材目录(B2c,ADR-061 补充九):随代码在 packages/theme/assets,启动时同步进对象存储 */
  PACK_ASSET_DIR: z.string().optional(),
  /**
   * 工具箱服务地址(ADR-070,截视频首帧等):生产默认 compose 内网服务名;
   * 本地默认不设=功能关闭(分镜缩略图沿用 AI 首帧图),要试就本地起 apps/toolbox 再指过去
   */
  TOOLBOX_URL: z.string().optional(),
  /**
   * AI 小秘书的循环在哪里跑(ADR-090):worker = 单独的 worker 进程(dist/worker.js)领排队的轮次,
   * 对话接口只排队、读事件表;inline = 跑在这个进程里。生产默认 worker,开发和测试默认 inline
   */
  ASSISTANT_EXECUTION: z.enum(["inline", "worker"]).optional(),
  /** worker 的实例名(心跳和领走的轮次上记它);默认主机名 */
  ASSISTANT_WORKER_INSTANCE: z.string().optional(),
  /** 站点对外地址(接入我的 Codex 给创作者的安装命令里用,ADR-092);生产默认 https://actiwave.ai,开发按请求的 Host 推 */
  PUBLIC_ORIGIN: z.string().url().optional(),
  /** 本机连接器安装包目录(npm pack 的 codex-link-<版本>.tgz;镜像构建时生成,ADR-092) */
  CODEX_LINK_PKG_DIR: z.string().optional(),
  /** 日志级别(pino,ADR-041;默认 info) */
  LOG_LEVEL: z
    .enum(["fatal", "error", "warn", "info", "debug", "trace"])
    .optional(),
});

function parseInviteCodes(value: string | undefined, production: boolean): string[] | null {
  if (value === undefined) return production ? [] : null;
  const codes = value.split(",").map((s) => s.trim()).filter(Boolean);
  return codes.includes("*") ? null : codes;
}

const raw: Record<string, string | undefined> = { ...process.env };
// 开发默认值(prod 不给:缺项走统一报错退出)
if (!isProduction) {
  raw.DATABASE_URL ??= "postgres://actiwave:actiwave@localhost:5432/actiwave";
  raw.JWT_SECRET ??= "dev-secret-change-me";
}

const parsed = EnvSchema.safeParse(raw);
if (!parsed.success) {
  const issues = parsed.error.issues
    .map((i) => `  - ${i.path.join(".") || "(root)"}: ${i.message}`)
    .join("\n");
  console.error(`[config] 环境变量校验失败(${parsed.error.issues.length} 项):\n${issues}`);
  process.exit(1);
}
const e = parsed.data;
if (isProduction) {
  const missing: string[] = [];
  if (e.JWT_SECRET === "dev-secret-change-me") missing.push("JWT_SECRET 不能用开发默认值");
  if (!e.APP_SECRET) missing.push("APP_SECRET(渠道密钥加密根钥)");
  if (missing.length) {
    console.error(`[config] 生产环境配置不合规:\n${missing.map((m) => `  - ${m}`).join("\n")}`);
    process.exit(1);
  }
}

export const env = {
  NODE_ENV: e.NODE_ENV,
  PLAYER_FONT_DIR: e.PLAYER_FONT_DIR,
  /** 空串=显式关闭 */
  TOOLBOX_URL: (e.TOOLBOX_URL ?? (isProduction ? "http://toolbox:8090" : "")).replace(/\/+$/, "") || null,
  // 本地与镜像里服务端的工作目录都是 apps/server(镜像为 /repo/apps/server),素材在仓库 packages/theme/assets
  PACK_ASSET_DIR: e.PACK_ASSET_DIR ?? resolve(process.cwd(), "../../packages/theme/assets"),
  PORT: e.PORT,
  PUBLIC_ORIGIN: (e.PUBLIC_ORIGIN ?? (isProduction ? "https://actiwave.ai" : "")).replace(/\/+$/, "") || null,
  CODEX_LINK_PKG_DIR: e.CODEX_LINK_PKG_DIR ?? resolve(process.cwd(), "codex-link-pkg"),
  DATABASE_URL: e.DATABASE_URL,
  JWT_SECRET: e.JWT_SECRET,
  JWT_EXPIRES_IN: e.JWT_EXPIRES_IN,
  /** API 文档(/api/docs):开发默认开,生产默认关,可用 env 显式覆盖 */
  API_DOCS_ENABLED:
    e.API_DOCS_ENABLED !== undefined ? e.API_DOCS_ENABLED === "true" : !isProduction,
  /** builder 构建机鉴权 token(ADR-034 远程模式;无则 builder 端点 401) */
  BUILDER_TOKEN: e.BUILDER_TOKEN ?? (isProduction ? "" : "dev-builder-token"),
  /** 服务监控(ADR-036):实例标识(同宿主多容器时区分部署) */
  SERVICE_INSTANCE: e.SERVICE_INSTANCE,
  /** 服务监控:web 探活地址(生产=compose 内网服务名,本地=localhost) */
  WEB_PROBE_URL: e.WEB_PROBE_URL,
  /** CORS allowlist(已去空白/去空项;空数组=不注册跨域——dev rewrites 与 prod nginx 均同源) */
  // 客户端壳层(ADR-047/049)的 WebView 来源:iOS/macOS 为 tauri://localhost,Android/Windows 为 http://tauri.localhost
  CORS_ORIGINS: (e.CORS_ORIGINS ?? (isProduction
    ? "https://actiwave.ai,tauri://localhost,http://tauri.localhost"
    : "http://localhost:3002,http://localhost:1420,tauri://localhost,http://tauri.localhost"))
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean),
  /** 自助开通创作者:null=开放;[]=关闭;否则须提交其中一个邀请码 */
  CREATOR_INVITE_CODES: parseInviteCodes(e.CREATOR_INVITE_CODES, isProduction),
  /** 日志级别(pino;默认 info) */
  LOG_LEVEL: e.LOG_LEVEL ?? "info",
  /** AI 小秘书的循环在哪里跑(ADR-090) */
  ASSISTANT_EXECUTION: e.ASSISTANT_EXECUTION ?? (isProduction ? "worker" : "inline"),
  ASSISTANT_WORKER_INSTANCE: e.ASSISTANT_WORKER_INSTANCE,
} as const;

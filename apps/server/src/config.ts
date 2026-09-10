/**
 * 环境配置:启动时读 .env(存在则),开发默认值保证 `pnpm dev` 开箱即跑;
 * 生产(NODE_ENV=production)缺关键项直接 fail-fast。
 */
try {
  process.loadEnvFile?.();
} catch {
  // 无 .env 文件时使用默认值
}

const isProduction = process.env.NODE_ENV === "production";

const jwtSecret = process.env.JWT_SECRET ?? "dev-secret-change-me";
if (isProduction && jwtSecret === "dev-secret-change-me") {
  throw new Error("[config] 生产环境必须设置 JWT_SECRET");
}

export const env = {
  NODE_ENV: process.env.NODE_ENV ?? "development",
  PORT: Number(process.env.PORT ?? 3001),
  DATABASE_URL:
    process.env.DATABASE_URL ??
    "postgres://actiwave:actiwave@localhost:5432/actiwave",
  JWT_SECRET: jwtSecret,
  JWT_EXPIRES_IN: process.env.JWT_EXPIRES_IN ?? "7d",
  /** API 文档(/api/docs):开发默认开,生产默认关,可用 env 显式覆盖 */
  API_DOCS_ENABLED:
    process.env.API_DOCS_ENABLED !== undefined
      ? process.env.API_DOCS_ENABLED === "true"
      : !isProduction,
  /** builder 构建机鉴权 token(ADR-034 远程模式;无则 builder 端点 401) */
  BUILDER_TOKEN: process.env.BUILDER_TOKEN ?? (isProduction ? "" : "dev-builder-token"),
  /** 服务监控(ADR-036):实例标识(同宿主多容器时区分部署) */
  SERVICE_INSTANCE: process.env.SERVICE_INSTANCE ?? "default",
  /** 服务监控:web 探活地址(生产=compose 内网服务名,本地=localhost) */
  WEB_PROBE_URL: process.env.WEB_PROBE_URL ?? (isProduction ? "http://web:3002" : "http://localhost:3002"),
} as const;

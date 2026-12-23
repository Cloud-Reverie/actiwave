import { ClientAppModule } from "./modules/client-app/client-app.module";
import { Module } from "@nestjs/common";
import { LoggerModule } from "nestjs-pino";
import { isQuietRequest } from "./common/quiet-requests";
import { AdminModule } from "./modules/admin/admin.module";
import { AuthModule } from "./modules/auth/auth.module";
import { HealthModule } from "./modules/health/health.module";
import { UsersModule } from "./modules/users/users.module";
import { DocsModule } from "./docs/docs.module";
import { ProjectsModule } from "./modules/projects/projects.module";
import { PublishingModule } from "./modules/publishing/publishing.module";
import { ExportsModule } from "./modules/exports/export.module";
import { BuilderModule } from "./modules/builder/builder.module";
import { LlmModule } from "./modules/llm/llm.module";
import { ThemesModule } from "./modules/themes/themes.module";
import { DraftsModule } from "./modules/drafts/drafts.module";
import { AssetsModule } from "./modules/assets/assets.module";
import { MonitorModule } from "./modules/monitor/monitor.module";
import { AssistantModule } from "./modules/assistant/assistant.module";
import { CodexLinkModule } from "./modules/codex-link/codex-link.module";
import { WikiModule } from "./modules/wiki/wiki.module";
import { QueueLifecycle } from "./infra/queue";
import { env } from "./config";

/**
 * 模块化单体:模块边界 = 未来拆服务的接缝。
 * 规划模块:auth / users / projects / assets / generation / publishing / play / admin。
 * 认证与授权为全局 Guard,在 AuthModule 中注册。
 * 生成执行已拆到 apps/agent(ADR-019):server 只入队(QueueLifecycle 管连接起停)。
 * 构建执行已拆到 apps/builder(ADR-034):导出打包/平台构建在构建机 worker。
 */
@Module({
  imports: [
    // pino 请求/应用日志(ADR-041):JSON 输出,reqId 尊重入站 x-request-id 并回写响应头;
    // 健康检查与埋点上报不记(isQuietRequest);鉴权头脱敏
    LoggerModule.forRoot({
      pinoHttp: {
        level: env.LOG_LEVEL,
        redact: {
          paths: ["req.headers.authorization", "req.headers.cookie"],
          censor: "[REDACTED]",
        },
        autoLogging: { ignore: (req) => isQuietRequest(req as { url?: string; originalUrl?: string }) },
        customProps: (req) => ({ service: "actiwave-server", reqId: req.id }),
      },
    }),
    HealthModule, UsersModule, AuthModule, AdminModule, ProjectsModule, PublishingModule, ExportsModule, BuilderModule, LlmModule, AssetsModule, MonitorModule, DocsModule, ClientAppModule, ThemesModule, DraftsModule, AssistantModule, CodexLinkModule, WikiModule,
  ],
  providers: [QueueLifecycle],
})
export class AppModule {}

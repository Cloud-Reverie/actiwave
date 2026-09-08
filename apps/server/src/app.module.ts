import { Module } from "@nestjs/common";
import { AdminModule } from "./modules/admin/admin.module";
import { AuthModule } from "./modules/auth/auth.module";
import { HealthModule } from "./modules/health/health.module";
import { UsersModule } from "./modules/users/users.module";
import { DocsModule } from "./docs/docs.module";
import { ProjectsModule } from "./modules/projects/projects.module";
import { PublishingModule } from "./modules/publishing/publishing.module";
import { LlmModule } from "./modules/llm/llm.module";
import { AssetsModule } from "./modules/assets/assets.module";
import { QueueLifecycle } from "./infra/queue";

/**
 * 模块化单体:模块边界 = 未来拆服务的接缝。
 * 规划模块:auth / users / projects / assets / generation / publishing / play / admin。
 * 认证与授权为全局 Guard,在 AuthModule 中注册。
 * 生成执行已拆到 apps/agent(ADR-019):server 只入队(QueueLifecycle 管连接起停)。
 */
@Module({
  imports: [HealthModule, UsersModule, AuthModule, AdminModule, ProjectsModule, PublishingModule, LlmModule, AssetsModule, DocsModule],
  providers: [QueueLifecycle],
})
export class AppModule {}

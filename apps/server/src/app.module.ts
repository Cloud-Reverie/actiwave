import { Module } from "@nestjs/common";
import { HealthModule } from "./modules/health/health.module";

/**
 * 模块化单体:模块边界 = 未来拆服务的接缝。
 * 规划模块:auth / users / projects / assets / generation / publishing / play / admin。
 */
@Module({
  imports: [HealthModule],
})
export class AppModule {}

import { Module } from "@nestjs/common";
import { AiAdminController, LlmAdminController, LlmSkillController, CreatorImageModelsController, CreatorQuotaController, CreatorTextModelsController, CreatorUsageController, CreatorVideoModelsController, UsageAdminController } from "./llm.controller";
import { UsageService } from "./usage.service";
import { LlmService } from "./llm.service";
import { QuotaService } from "./quota.service";
import { AiConfigService } from "./ai-config.service";

@Module({
  controllers: [AiAdminController, LlmAdminController, UsageAdminController, LlmSkillController, CreatorQuotaController, CreatorUsageController, CreatorVideoModelsController, CreatorImageModelsController, CreatorTextModelsController],
  providers: [LlmService, QuotaService, AiConfigService, UsageService],
  exports: [LlmService, QuotaService, AiConfigService, UsageService],
})
export class LlmModule {}

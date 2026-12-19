import { Module } from "@nestjs/common";
import { AiAdminController, CreatorCreditsController, CreditsAdminController, LlmSkillController, CreatorImageModelsController, CreatorTextModelsController, CreatorUsageController, CreatorVideoModelsController, UsageAdminController } from "./llm.controller";
import { CreditsService } from "./credits.service";
import { UsageService } from "./usage.service";
import { LlmService } from "./llm.service";
import { QuotaService } from "./quota.service";
import { AiConfigService } from "./ai-config.service";

@Module({
  controllers: [AiAdminController, CreditsAdminController, UsageAdminController, LlmSkillController, CreatorCreditsController, CreatorUsageController, CreatorVideoModelsController, CreatorImageModelsController, CreatorTextModelsController],
  providers: [LlmService, QuotaService, AiConfigService, UsageService, CreditsService],
  exports: [LlmService, QuotaService, AiConfigService, UsageService, CreditsService],
})
export class LlmModule {}

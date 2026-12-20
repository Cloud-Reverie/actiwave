import { Module } from "@nestjs/common";
import { CodexLinkModule } from "../codex-link/codex-link.module";
import { AiAdminController, CodexFallbackController, CreatorCreditsController, CreditsAdminController, LlmSkillController, CreatorImageModelsController, CreatorTextModelsController, CreatorUsageController, CreatorVideoModelsController, UsageAdminController } from "./llm.controller";
import { CreditsService } from "./credits.service";
import { UsageService } from "./usage.service";
import { LlmService } from "./llm.service";
import { QuotaService } from "./quota.service";
import { AiConfigService } from "./ai-config.service";

@Module({
  imports: [CodexLinkModule],
  controllers: [AiAdminController, CodexFallbackController, CreditsAdminController, UsageAdminController, LlmSkillController, CreatorCreditsController, CreatorUsageController, CreatorVideoModelsController, CreatorImageModelsController, CreatorTextModelsController],
  providers: [LlmService, QuotaService, AiConfigService, UsageService, CreditsService],
  exports: [LlmService, QuotaService, AiConfigService, UsageService, CreditsService],
})
export class LlmModule {}

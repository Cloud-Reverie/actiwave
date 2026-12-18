import { Module } from "@nestjs/common";
import { AiAdminController, LlmAdminController, LlmSkillController, CreatorImageModelsController, CreatorQuotaController, CreatorTextModelsController, CreatorVideoModelsController } from "./llm.controller";
import { LlmService } from "./llm.service";
import { QuotaService } from "./quota.service";
import { AiConfigService } from "./ai-config.service";

@Module({
  controllers: [AiAdminController, LlmAdminController, LlmSkillController, CreatorQuotaController, CreatorVideoModelsController, CreatorImageModelsController, CreatorTextModelsController],
  providers: [LlmService, QuotaService, AiConfigService],
  exports: [LlmService, QuotaService, AiConfigService],
})
export class LlmModule {}

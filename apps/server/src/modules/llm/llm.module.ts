import { Module } from "@nestjs/common";
import { LlmAdminController, LlmSkillController, CreatorImageModelsController, CreatorQuotaController, CreatorTextModelsController, CreatorVideoModelsController } from "./llm.controller";
import { LlmService } from "./llm.service";
import { QuotaService } from "./quota.service";

@Module({
  controllers: [LlmAdminController, LlmSkillController, CreatorQuotaController, CreatorVideoModelsController, CreatorImageModelsController, CreatorTextModelsController],
  providers: [LlmService, QuotaService],
  exports: [LlmService, QuotaService],
})
export class LlmModule {}

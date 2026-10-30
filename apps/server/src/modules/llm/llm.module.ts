import { Module } from "@nestjs/common";
import { LlmAdminController, LlmSkillController, CreatorQuotaController } from "./llm.controller";
import { LlmService } from "./llm.service";
import { QuotaService } from "./quota.service";

@Module({
  controllers: [LlmAdminController, LlmSkillController, CreatorQuotaController],
  providers: [LlmService, QuotaService],
  exports: [LlmService, QuotaService],
})
export class LlmModule {}

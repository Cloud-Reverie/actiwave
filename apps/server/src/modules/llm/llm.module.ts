import { Module } from "@nestjs/common";
import { LlmAdminController, LlmSkillController } from "./llm.controller";
import { LlmService } from "./llm.service";

@Module({
  controllers: [LlmAdminController, LlmSkillController],
  providers: [LlmService],
  exports: [LlmService],
})
export class LlmModule {}

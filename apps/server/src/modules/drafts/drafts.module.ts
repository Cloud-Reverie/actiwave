import { Module } from "@nestjs/common";
import { LlmModule } from "../llm/llm.module";
import { ProjectsModule } from "../projects/projects.module";
import { DraftsController } from "./drafts.controller";
import { DraftsService } from "./drafts.service";

@Module({
  imports: [LlmModule, ProjectsModule],
  controllers: [DraftsController],
  providers: [DraftsService],
  exports: [DraftsService], // 小秘书的 skill_draft 复用起草(ADR-088)
})
export class DraftsModule {}

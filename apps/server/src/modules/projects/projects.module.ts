import { Module } from "@nestjs/common";
import { LlmModule } from "../llm/llm.module";
import { ProjectsController } from "./projects.controller";
import { WizardController } from "./wizard.controller";
import { ProjectsRepository } from "./projects.repository";
import { ProjectsService } from "./projects.service";
import { WizardService } from "./wizard.service";
import { ScriptService } from "./script.service";

@Module({
  imports: [LlmModule], // 视频 prompt 生成(ADR-026)与新建向导(ADR-038)复用 skill 执行(runSkillOnce)
  controllers: [WizardController, ProjectsController],
  providers: [ProjectsService, ProjectsRepository, WizardService, ScriptService],
  exports: [ProjectsService, ProjectsRepository], // PublishingModule 复用组装与仓库(ADR-028)
})
export class ProjectsModule {}

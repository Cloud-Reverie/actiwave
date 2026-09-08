import { Module } from "@nestjs/common";
import { LlmModule } from "../llm/llm.module";
import { ProjectsController } from "./projects.controller";
import { ProjectsRepository } from "./projects.repository";
import { ProjectsService } from "./projects.service";

@Module({
  imports: [LlmModule], // 视频 prompt 生成(ADR-026)复用 skill 执行(runSkillOnce)
  controllers: [ProjectsController],
  providers: [ProjectsService, ProjectsRepository],
  exports: [ProjectsService, ProjectsRepository], // PublishingModule 复用组装与仓库(ADR-028)
})
export class ProjectsModule {}

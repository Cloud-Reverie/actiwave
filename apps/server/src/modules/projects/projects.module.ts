import { Module } from "@nestjs/common";
import { LlmModule } from "../llm/llm.module";
import { ProjectsController } from "./projects.controller";
import { ProjectsRepository } from "./projects.repository";
import { ProjectsService } from "./projects.service";

@Module({
  imports: [LlmModule], // 视频 prompt 生成(ADR-026)复用 skill 执行(runSkillOnce)
  controllers: [ProjectsController],
  providers: [ProjectsService, ProjectsRepository],
})
export class ProjectsModule {}

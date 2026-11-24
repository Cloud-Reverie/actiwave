import { Module } from "@nestjs/common";
import { LlmModule } from "../llm/llm.module";
import { ProjectsModule } from "../projects/projects.module";
import { ThemesController } from "./themes.controller";
import { ThemesService } from "./themes.service";

@Module({
  imports: [LlmModule, ProjectsModule],
  controllers: [ThemesController],
  providers: [ThemesService],
})
export class ThemesModule {}

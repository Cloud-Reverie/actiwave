import { FilesController } from './files.controller';
import { Module } from "@nestjs/common";
import { AssetsController, AssetTasksController } from "./assets.service";
import { AssetsService } from "./assets.service";
import { BoardGenerateController, BoardGenerateService } from "./board-generate";
import { CodexImagesController, CodexImagesService } from "./codex-images";
import { LlmModule } from "../llm/llm.module";
import { CodexLinkModule } from "../codex-link/codex-link.module";

@Module({
  imports: [LlmModule, CodexLinkModule], // 设定图按技能配置渲染提示词(代码默认+后台覆盖)
  controllers: [AssetsController, AssetTasksController, FilesController, BoardGenerateController, CodexImagesController],
  providers: [AssetsService, BoardGenerateService, CodexImagesService],
  exports: [AssetsService, BoardGenerateService, CodexImagesService], // 译文配音(ADR-074 第 4 期)复用受理与采纳;画布板上的生成和设定图给 AI 小秘书用
})
export class AssetsModule {}

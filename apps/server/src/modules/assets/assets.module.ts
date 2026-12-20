import { FilesController } from './files.controller';
import { Module } from "@nestjs/common";
import { AssetsController, AssetTasksController } from "./assets.service";
import { AssetsService } from "./assets.service";
import { BoardGenerateController, BoardGenerateService } from "./board-generate";
import { LlmModule } from "../llm/llm.module";
import { CodexLinkModule } from "../codex-link/codex-link.module";

@Module({
  imports: [LlmModule, CodexLinkModule], // imageset 渲染 skill 配置(代码默认+admin 覆盖)
  controllers: [AssetsController, AssetTasksController, FilesController, BoardGenerateController],
  providers: [AssetsService, BoardGenerateService],
  exports: [AssetsService, BoardGenerateService], // 译文配音(ADR-074 第 4 期)复用受理与采纳;画布板上的生成给 AI 小秘书用
})
export class AssetsModule {}

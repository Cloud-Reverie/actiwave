import { FilesController } from './files.controller';
import { Module } from "@nestjs/common";
import { AssetsController, AssetTasksController } from "./assets.service";
import { AssetsService } from "./assets.service";
import { LlmModule } from "../llm/llm.module";

@Module({
  imports: [LlmModule], // imageset 渲染 skill 配置(代码默认+admin 覆盖)
  controllers: [AssetsController, AssetTasksController, FilesController],
  providers: [AssetsService],
  exports: [AssetsService], // 译文配音(ADR-074 第 4 期)复用受理与采纳
})
export class AssetsModule {}

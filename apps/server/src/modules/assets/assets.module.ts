import { Module } from "@nestjs/common";
import { AssetsController, FilesController } from "./assets.service";
import { AssetsService } from "./assets.service";
import { LlmModule } from "../llm/llm.module";

@Module({
  imports: [LlmModule],
  controllers: [AssetsController, FilesController],
  providers: [AssetsService],
})
export class AssetsModule {}

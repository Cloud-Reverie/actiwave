import { Module } from "@nestjs/common";
import { AssetsController, AssetTasksController, FilesController } from "./assets.service";
import { AssetsService } from "./assets.service";

@Module({
  controllers: [AssetsController, AssetTasksController, FilesController],
  providers: [AssetsService],
})
export class AssetsModule {}

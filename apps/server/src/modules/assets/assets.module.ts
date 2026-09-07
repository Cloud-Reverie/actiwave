import { Module } from "@nestjs/common";
import { AssetsController, FilesController } from "./assets.service";
import { AssetsService } from "./assets.service";

@Module({
  controllers: [AssetsController, FilesController],
  providers: [AssetsService],
})
export class AssetsModule {}

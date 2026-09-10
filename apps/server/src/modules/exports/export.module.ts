import { Module } from "@nestjs/common";
import { ExportsController } from "./exports.controller";
import { ExportsRepository } from "./exports.repository";
import { ExportsService } from "./exports.service";

/** 导出域(ADR-034):server 侧只做入队与任务视图;构建在 apps/builder worker。 */
@Module({
  controllers: [ExportsController],
  providers: [ExportsService, ExportsRepository],
})
export class ExportsModule {}

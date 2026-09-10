import { Module } from "@nestjs/common";
import { MonitorController } from "./monitor.controller";
import { MonitorService } from "./monitor.service";

/** 服务监控(ADR-036):server 自采 + web 探活 + 心跳表聚合。 */
@Module({
  controllers: [MonitorController],
  providers: [MonitorService],
})
export class MonitorModule {}

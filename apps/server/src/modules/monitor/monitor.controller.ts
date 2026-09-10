import { Controller, Get } from "@nestjs/common";
import type { MonitorSnapshot } from "@actiwave/api";
import { MonitorService } from "./monitor.service";

/**
 * 服务监控 · 管理端(ADR-036):GET /api/admin/monitor/services。
 * 权限走 admin 通配(casbin `('admin','*','*')` 自动覆盖,无需专门规则)。
 */
@Controller("admin/monitor")
export class MonitorController {
  constructor(private readonly monitor: MonitorService) {}

  @Get("services")
  services(): Promise<MonitorSnapshot> {
    return this.monitor.snapshot();
  }
}

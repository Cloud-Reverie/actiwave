import { Controller, Get } from "@nestjs/common";
import { SCHEMA_VERSION } from "@qianmu/dsl";

@Controller("health")
export class HealthController {
  @Get()
  check(): { ok: boolean; service: string; schemaVersion: number } {
    return { ok: true, service: "qianmu-server", schemaVersion: SCHEMA_VERSION };
  }
}

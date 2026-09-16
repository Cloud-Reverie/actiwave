import { Controller, Get, Res } from "@nestjs/common";
import type { FastifyReply } from "fastify";
import { SCHEMA_VERSION } from "@actiwave/dsl";
import { Public } from "../../common/decorators/public.decorator";
import { probeDependencies, type ProbeResult } from "./probes";

@Public()
@Controller("health")
export class HealthController {
  /** 轻探活:进程活着即 200(nginx/CF/部署脚本基础检查用) */
  @Get()
  check(): { ok: boolean; service: string; schemaVersion: number } {
    return { ok: true, service: "actiwave-server", schemaVersion: SCHEMA_VERSION };
  }

  /**
   * 深探针(ADR-041):DB/队列/存储任一失败整体 503,部署脚本与外部监控用;
   * 机器面端点,不给内部错误细节,只回各项 ok + 耗时(人看的入口在 /admin/monitor)。
   */
  @Get("deep")
  async deep(@Res({ passthrough: true }) reply: FastifyReply): Promise<{
    ok: boolean;
    service: string;
    probes: ProbeResult[];
  }> {
    const probes = await probeDependencies();
    const ok = probes.every((p) => p.ok);
    reply.status(ok ? 200 : 503);
    return { ok, service: "actiwave-server", probes };
  }
}

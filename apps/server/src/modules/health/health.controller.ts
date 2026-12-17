import { Controller, Get, Res } from "@nestjs/common";
import type { FastifyReply } from "fastify";
import { SCHEMA_VERSION } from "@actiwave/dsl";
import { Public } from "../../common/decorators/public.decorator";
import { serverContentGate } from "../../infra/content-gate";
import { probeDependencies, type ProbeResult } from "./probes";

@Public()
@Controller("health")
export class HealthController {
  /**
   * 轻探活:进程活着即 200(nginx/CF/部署脚本基础检查用)。
   * opened = 内容迁移闸门已开放(ADR-079;未开放时其余接口回 503 upgrading),部署切换脚本靠它确认开放。
   */
  @Get()
  async check(): Promise<{ ok: boolean; service: string; schemaVersion: number; opened: boolean }> {
    return { ok: true, service: "actiwave-server", schemaVersion: SCHEMA_VERSION, opened: await serverContentGate.check() };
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
    opened: boolean;
  }> {
    const [probes, opened] = await Promise.all([probeDependencies(), serverContentGate.check()]);
    const ok = probes.every((p) => p.ok);
    reply.status(ok ? 200 : 503);
    return { ok, service: "actiwave-server", probes, opened };
  }
}

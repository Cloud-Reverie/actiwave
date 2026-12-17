/**
 * server 的请求闸门(ADR-079):内容迁移都已完成并写了开放标记之前,除健康检查外的接口一律回 503 + code "upgrading"。
 *
 * - 没开放时每个请求查一次库(同一时刻的并发请求合用一次查询);看到开放就记住,之后不再查。
 *   切换脚本写开放标记之后,下一个请求就放行,不用重启、不用通知。
 * - 健康检查放行,并在回答里带 opened,切换脚本靠它确认 server 已开放。
 * - 闸门挡不住启动时的一次性写入(模型路由与提示词模板同步、AI 素材文件夹回填、主题包素材同步、队列启动与声明):
 *   它们在没开放时也会执行,所以规则是启动步骤不读写内容迁移要动的表(分镜、版本快照与发布包)。
 * - 查不了库时按没开放处理(健康检查照常回答 opened=false)。
 */
import { describeContentGate, readContentGate } from "@actiwave/db/content-gate";
import { log } from "../common/log";
import { postgresClient } from "./db/client";

export const UPGRADING_CODE = "upgrading";

/** 闸门前放行的路径(全局前缀 /api 之后的健康检查) */
const HEALTH_PATHS = new Set(["/api/health", "/api/health/deep"]);

export function isHealthPath(url: string): boolean {
  const path = url.split("?", 1)[0]!.replace(/\/+$/, "");
  return HEALTH_PATHS.has(path);
}

class ServerContentGate {
  private opened = false;
  private inflight: Promise<boolean> | null = null;
  private lastReported: string | null = null;

  get isKnownOpen(): boolean {
    return this.opened;
  }

  /** 开放了没有(开放后不再查库) */
  async check(): Promise<boolean> {
    if (this.opened) return true;
    this.inflight ??= this.query().finally(() => {
      this.inflight = null;
    });
    return this.inflight;
  }

  private async query(): Promise<boolean> {
    try {
      const gate = await readContentGate(postgresClient);
      if (gate.state === "open") {
        this.opened = true;
        log.info("内容迁移已开放,接口开始接请求");
        return true;
      }
      this.report(`闸门未开放:${describeContentGate(gate)}`);
      return false;
    } catch (error) {
      this.report(`闸门查不了库,按未开放处理:${error instanceof Error ? error.message : String(error)}`);
      return false;
    }
  }

  /** 原因变了才写一行日志(没开放时每个请求都查,不刷屏) */
  private report(message: string): void {
    if (message === this.lastReported) return;
    this.lastReported = message;
    log.warn(message);
  }
}

export const serverContentGate = new ServerContentGate();

/**
 * 接入我的 Codex(ADR-092)的接口:创作端 /api/creator/codex-link/*(要登录,创作者角色),
 * 本机连接器 /api/codex-link/*(不走登录,凭电脑凭证;兑换口令和下载安装包不用凭证)。
 */
import { Body, Controller, Delete, Get, Headers, HttpCode, Param, Post, Put, Req, Res } from "@nestjs/common";
import type { FastifyReply, FastifyRequest } from "fastify";
import { z } from "zod";
import {
  CodexLinkHeartbeatSchema, CodexLinkNextSchema, CodexLinkPrefsPatchSchema, CodexLinkRedeemSchema, CodexLinkResultSchema,
  type CodexLinkActivity, type CodexLinkConnect, type CodexLinkHeartbeatInput, type CodexLinkHeartbeatResult, type CodexLinkNextInput, type CodexLinkNextResult,
  type CodexLinkPrefs, type CodexLinkPrefsPatch, type CodexLinkRedeemInput, type CodexLinkRedeemResult, type CodexLinkResultInput, type CodexLinkStatus,
} from "@actiwave/api";
import { CurrentUser, type AuthUser } from "../../common/decorators/current-user.decorator";
import { Public } from "../../common/decorators/public.decorator";
import { ZodValidationPipe } from "../../common/pipes/zod-validation.pipe";
import { env } from "../../config";
import { CodexLinkService } from "./codex-link.service";

const IdPipe = new ZodValidationPipe(z.uuid());

/** 给创作者的安装命令里用的站点地址:配置了就用配置的,否则按这次请求的地址推(开发环境) */
function originOf(req: FastifyRequest): string {
  if (env.PUBLIC_ORIGIN) return env.PUBLIC_ORIGIN;
  const proto = String(req.headers["x-forwarded-proto"] ?? req.protocol ?? "http").split(",")[0]!.trim();
  const host = String(req.headers["x-forwarded-host"] ?? req.headers.host ?? "localhost").split(",")[0]!.trim();
  return `${proto}://${host}`;
}

@Controller("creator/codex-link")
export class CodexLinkController {
  constructor(private readonly link: CodexLinkService) {}

  @Get("status")
  status(@CurrentUser() user: AuthUser): Promise<CodexLinkStatus> {
    return this.link.status(user.id);
  }

  @Get("activity")
  activity(@CurrentUser() user: AuthUser): Promise<CodexLinkActivity> {
    return this.link.activity(user.id);
  }

  @Post("connect")
  connect(@CurrentUser() user: AuthUser, @Req() req: FastifyRequest): Promise<CodexLinkConnect> {
    return this.link.connect(user.id, originOf(req));
  }

  @Delete("device")
  @HttpCode(200)
  disconnect(@CurrentUser() user: AuthUser): Promise<{ ok: true }> {
    return this.link.disconnect(user.id);
  }

  @Put("prefs")
  prefs(@CurrentUser() user: AuthUser, @Body(new ZodValidationPipe(CodexLinkPrefsPatchSchema)) body: CodexLinkPrefsPatch): Promise<CodexLinkPrefs> {
    return this.link.savePrefs(user.id, body);
  }
}

@Public()
@Controller("codex-link")
export class CodexLinkConnectorController {
  constructor(private readonly link: CodexLinkService) {}

  @Post("redeem")
  redeem(@Body(new ZodValidationPipe(CodexLinkRedeemSchema)) body: CodexLinkRedeemInput): Promise<CodexLinkRedeemResult> {
    return this.link.redeem(body);
  }

  @Post("heartbeat")
  @HttpCode(200)
  async heartbeat(@Headers("authorization") auth: string | undefined, @Body(new ZodValidationPipe(CodexLinkHeartbeatSchema)) body: CodexLinkHeartbeatInput): Promise<CodexLinkHeartbeatResult> {
    const device = await this.link.authenticate(auth);
    return this.link.heartbeat(device, { ...body, running: body.running ?? [] });
  }

  @Post("jobs/next")
  @HttpCode(200)
  async next(@Headers("authorization") auth: string | undefined, @Body(new ZodValidationPipe(CodexLinkNextSchema)) body: CodexLinkNextInput, @Req() req: FastifyRequest): Promise<CodexLinkNextResult> {
    const device = await this.link.authenticate(auth);
    // 连接器断开长轮询时不再领任务(领了也没人做)
    const abort = new AbortController();
    const onClose = () => abort.abort();
    req.raw.once("close", onClose);
    try {
      return { job: await this.link.next(device, body, abort.signal) };
    } finally {
      req.raw.off("close", onClose);
    }
  }

  @Post("jobs/:id/result")
  @HttpCode(200)
  async result(@Headers("authorization") auth: string | undefined, @Param("id", IdPipe) id: string, @Body(new ZodValidationPipe(CodexLinkResultSchema)) body: CodexLinkResultInput): Promise<{ ok: true }> {
    const device = await this.link.authenticate(auth);
    return this.link.submit(device, id, body);
  }

  /** 出图任务的参考图(第三期):第 n 张,从 0 起 */
  @Get("jobs/:id/refs/:n")
  async ref(@Headers("authorization") auth: string | undefined, @Param("id", IdPipe) id: string,
    @Param("n", new ZodValidationPipe(z.coerce.number().int().min(0).max(8))) n: number, @Res() res: FastifyReply): Promise<void> {
    const device = await this.link.authenticate(auth);
    const { body, mime } = await this.link.refImage(device, id, n);
    void res.header("content-type", mime).header("cache-control", "no-store").send(Buffer.from(body));
  }

  /** 交回出图结果(第三期):请求体就是图片本身(PNG、JPEG、WebP),模型、思考强度和用时放在请求头里 */
  @Post("jobs/:id/image")
  @HttpCode(200)
  async image(@Headers("authorization") auth: string | undefined, @Param("id", IdPipe) id: string, @Req() req: FastifyRequest): Promise<{ ok: true }> {
    const device = await this.link.authenticate(auth);
    const body = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
    const header = (name: string) => {
      const v = req.headers[name];
      return typeof v === "string" && v ? decodeURIComponent(v).slice(0, 120) : undefined;
    };
    const ms = Number(header("x-codex-ms"));
    return this.link.submitImage(device, id, body, req.headers["content-type"], {
      model: header("x-codex-model"), effort: header("x-codex-effort"), ...(Number.isFinite(ms) && ms >= 0 ? { ms: Math.round(ms) } : {}),
    });
  }

  @Delete("device")
  @HttpCode(200)
  async unregister(@Headers("authorization") auth: string | undefined): Promise<{ ok: true }> {
    const device = await this.link.authenticate(auth);
    return this.link.unregister(device);
  }

  @Get("pkg/:file")
  pkg(@Param("file") file: string, @Res() res: FastifyReply): void {
    const body = this.link.packageFile(file);
    void res.header("content-type", "application/gzip").header("cache-control", "public, max-age=31536000, immutable").send(body);
  }
}

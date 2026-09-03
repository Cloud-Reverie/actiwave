import { Controller, Get, Header, NotFoundException } from "@nestjs/common";
import { Public } from "../common/decorators/public.decorator";
import { env } from "../config";
import { buildOpenApiSpec } from "./openapi";

/**
 * API 文档:OpenAPI 3.1 规范 + Scalar 渲染页。
 * 开发默认开,生产默认关(env.API_DOCS_ENABLED);关闭时返回 404。
 */
@Public()
@Controller("docs")
export class DocsController {
  @Get("openapi.json")
  spec() {
    this.assertEnabled();
    return buildOpenApiSpec();
  }

  @Get()
  @Header("Content-Type", "text/html; charset=utf-8")
  ui() {
    this.assertEnabled();
    // Scalar 独立浏览器版:CDN 脚本 + data-url 指向本服务规范
    return `<!doctype html>
<html lang="zh-CN">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <title>千幕 API 文档</title>
  </head>
  <body>
    <script id="api-reference" data-url="/api/docs/openapi.json"></script>
    <script src="https://cdn.jsdelivr.net/npm/@scalar/api-reference"></script>
  </body>
</html>`;
  }

  private assertEnabled(): void {
    if (!env.API_DOCS_ENABLED) {
      throw new NotFoundException();
    }
  }
}

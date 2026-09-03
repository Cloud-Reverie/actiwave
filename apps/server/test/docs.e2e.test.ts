import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { NestFastifyApplication } from "@nestjs/platform-fastify";
import { createTestApp } from "./app";
import { env } from "../src/config";

let app: NestFastifyApplication;

beforeAll(async () => {
  app = await createTestApp();
});

afterAll(async () => {
  await app.close();
});

describe("API 文档(/api/docs,e2e)", () => {
  it("openapi.json:3.1 规范,契约路由全部登记,管理端带权限与 bearerAuth", async () => {
    const res = await app.inject({
      method: "GET",
      url: "/api/docs/openapi.json",
    });
    expect(res.statusCode).toBe(200);
    const spec = res.json();
    expect(spec.openapi).toBe("3.1.0");

    // 注册表里的关键路由都在
    for (const path of [
      "/api/health",
      "/api/auth/register",
      "/api/auth/login",
      "/api/users/me",
      "/api/users/me/become-creator",
      "/api/admin/users",
      "/api/admin/users/{id}",
    ]) {
      expect(spec.paths[path]).toBeDefined();
    }

    // 管理端:security + 错误响应齐全
    const adminList = spec.paths["/api/admin/users"].get;
    expect(adminList.security).toEqual([{ bearerAuth: [] }]);
    expect(adminList.responses["403"]).toBeDefined();
    expect(adminList.responses["400"]).toBeDefined();
    // 分页 query 参数由契约 schema 展开
    const queryParams = adminList.parameters.map((p: { name: string }) => p.name);
    expect(queryParams).toEqual(expect.arrayContaining(["page", "pageSize"]));

    // 响应体 schema 来自契约(JSON Schema 形状抽查)
    const registerBody = spec.paths["/api/auth/register"].post.requestBody
      .content["application/json"].schema;
    expect(registerBody.properties.username).toBeDefined();
    expect(registerBody.properties.password).toBeDefined();
  });

  it("文档 UI 页:HTML + 指向规范地址", async () => {
    const res = await app.inject({ method: "GET", url: "/api/docs" });
    expect(res.statusCode).toBe(200);
    expect(res.headers["content-type"]).toContain("text/html");
    expect(res.body).toContain("data-url=\"/api/docs/openapi.json\"");
  });

  it("关闭开关后 → 404(生产默认关闭的行为)", async () => {
    const original = env.API_DOCS_ENABLED;
    (env as { API_DOCS_ENABLED: boolean }).API_DOCS_ENABLED = false;
    try {
      const spec = await app.inject({ method: "GET", url: "/api/docs/openapi.json" });
      expect(spec.statusCode).toBe(404);
      const ui = await app.inject({ method: "GET", url: "/api/docs" });
      expect(ui.statusCode).toBe(404);
    } finally {
      (env as { API_DOCS_ENABLED: boolean }).API_DOCS_ENABLED = original;
    }
  });
});

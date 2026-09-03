import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { NestFastifyApplication } from "@nestjs/platform-fastify";
import { createTestApp } from "./app";
import { collectedRoutes } from "./app";
import { env } from "../src/config";
import { API_ROUTES } from "../src/docs/api-registry";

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

    const adminList = spec.paths["/api/admin/users"].get;
    expect(adminList.security).toEqual([{ bearerAuth: [] }]);
    expect(adminList.responses["403"]).toBeDefined();
    expect(adminList.responses["400"]).toBeDefined();
    const queryParams = adminList.parameters.map((p: { name: string }) => p.name);
    expect(queryParams).toEqual(expect.arrayContaining(["page", "pageSize"]));

    const registerBody = spec.paths["/api/auth/register"].post.requestBody
      .content["application/json"].schema;
    expect(registerBody.properties.username).toBeDefined();
    expect(registerBody.properties.password).toBeDefined();
  });

  it("filters 参数文档:字段白名单 + 操作符对照进规范", async () => {
    const res = await app.inject({
      method: "GET",
      url: "/api/docs/openapi.json",
    });
    const spec = res.json();
    const filtersParam = spec.paths["/api/admin/users"].get.parameters.find(
      (p: { name: string }) => p.name === "filters",
    );
    expect(filtersParam).toBeDefined();
    expect(filtersParam.description).toContain("username(eq|like)");
    expect(filtersParam.description).toContain("status(eq|ne|in)");

    const fields = spec.components.schemas.AdminUserFilterFields;
    expect(fields.properties.username.ops).toEqual(["eq", "like"]);
    expect(fields.properties.status.ops).toEqual(["eq", "ne", "in"]);
    // 值类型来自契约 schema(valueSchema 为 JSON Schema):status 枚举值可见
    expect(fields.properties.status.valueSchema.enum).toEqual(["active", "banned"]);
  });

  it("文档 UI 页:HTML + 指向规范地址", async () => {
    const res = await app.inject({ method: "GET", url: "/api/docs" });
    expect(res.statusCode).toBe(200);
    expect(res.headers["content-type"]).toContain("text/html");
    expect(res.body).toContain("data-url=\"/api/docs/openapi.json\"");
  });
});

describe("API 文档路由漂移检查(新增接口漏登记 → 红)", () => {
  it("fastify 实际业务路由与 api-registry 双向一致", () => {
    // fastify 参数风格 :id → OpenAPI 风格 {id};docs 自身路由豁免
    const actual = collectedRoutes
      .map((r) => `${r.method} ${r.url.replace(/:([A-Za-z0-9_]+)/g, "{$1}")}`)
      .filter((r) => !r.startsWith("GET /api/docs"));
    const registered = new Set(API_ROUTES.map((r) => `${r.method} ${r.path}`));

    // 正向:每个实际业务路由都已登记(新接口漏登记时此断言红,并列出清单)
    const unregistered = actual.filter((r) => !registered.has(r));
    expect(
      unregistered,
      `以下路由未登记进 docs/api-registry.ts: ${unregistered.join(", ")}`,
    ).toEqual([]);

    // 反向:注册表没有死条目(接口下线后应同步移除登记)
    const actualSet = new Set(actual);
    const dead = API_ROUTES.map((r) => `${r.method} ${r.path}`).filter(
      (r) => !actualSet.has(r),
    );
    expect(
      dead,
      `api-registry.ts 中存在实际不存在的路由: ${dead.join(", ")}`,
    ).toEqual([]);
  });

  it("开关关闭后 → 404(生产默认关闭的行为)", async () => {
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

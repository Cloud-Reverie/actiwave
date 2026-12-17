import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { NestFastifyApplication } from "@nestjs/platform-fastify";
import postgres from "postgres";
import { createTestApp } from "./app";

// 每个测试文件有自己的模块实例,这里的闸门从「没开放」开始;结束时把开放标记写回,后面的测试文件照常
let app: NestFastifyApplication;
const pg = postgres(process.env.DATABASE_URL!, { max: 1, onnotice: () => {} });

beforeAll(async () => {
  await pg`update content_migrations set opened_at = null`;
  app = await createTestApp();
});

afterAll(async () => {
  await pg`update content_migrations set opened_at = coalesce(opened_at, now())`;
  await app?.close();
  await pg.end();
});

describe("内容迁移闸门(ADR-079,e2e)", () => {
  it("开放之前只放健康检查(回答 opened=false),其余接口回 503 upgrading;写上开放标记后下一个请求就放行", async () => {
    const health = await app.inject({ method: "GET", url: "/api/health" });
    expect(health.statusCode).toBe(200);
    expect(health.json()).toMatchObject({ ok: true, opened: false });
    const deep = await app.inject({ method: "GET", url: "/api/health/deep?x=1" });
    expect(deep.json()).toMatchObject({ opened: false });

    for (const url of ["/api/works", "/api/auth/login", "/api/docs/openapi.json", "/api/healthz"]) {
      const res = await app.inject({ method: url.includes("login") ? "POST" : "GET", url, payload: url.includes("login") ? {} : undefined });
      expect(res.statusCode, url).toBe(503);
      expect(res.json(), url).toEqual({ code: "upgrading", message: "正在升级,请稍后再试" });
      expect(res.headers["retry-after"]).toBe("10");
    }

    await pg`update content_migrations set opened_at = now()`;
    expect((await app.inject({ method: "GET", url: "/api/docs/openapi.json" })).statusCode).toBe(200);
    expect((await app.inject({ method: "GET", url: "/api/health" })).json()).toMatchObject({ opened: true });

    // 开放之后记住,不再查库:标记被清掉也照常放行(换回旧库一定先停服务)
    await pg`update content_migrations set opened_at = null`;
    expect((await app.inject({ method: "GET", url: "/api/docs/openapi.json" })).statusCode).toBe(200);
  });
});

import { describe, expect, it } from "vitest";
import { isQuietRequest } from "./quiet-requests";

describe("isQuietRequest", () => {
  it("按完整路径判断(中间件里 req.url 已被剥掉 /api 前缀)", () => {
    expect(isQuietRequest({ url: "/health", originalUrl: "/api/health" })).toBe(true);
    expect(isQuietRequest({ url: "/health/deep", originalUrl: "/api/health/deep" })).toBe(true);
    expect(isQuietRequest({ url: "/works/w1/events", originalUrl: "/api/works/w1/events" })).toBe(true);
    expect(isQuietRequest({ url: "/api/works/w1/events?x=1" })).toBe(true);
  });

  it("其他路由照常记录", () => {
    expect(isQuietRequest({ url: "/works", originalUrl: "/api/works?limit=24" })).toBe(false);
    expect(isQuietRequest({ url: "/works/w1/eventsX", originalUrl: "/api/works/w1/eventsX" })).toBe(false);
    expect(isQuietRequest({ url: "/health", originalUrl: "/api/healthz" })).toBe(false);
  });
});

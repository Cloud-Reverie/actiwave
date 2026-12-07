import { describe, expect, it } from "vitest";
import { clientIp } from "./client-ip";

describe("clientIp", () => {
  it("只认 nginx 写入的 X-Real-IP", () => {
    expect(clientIp({ ip: "127.0.0.1", headers: { "x-real-ip": "203.0.113.7" } })).toBe("203.0.113.7");
  });

  it("忽略客户端可伪造的 CF-Connecting-IP 与 X-Forwarded-For", () => {
    expect(
      clientIp({
        ip: "127.0.0.1",
        headers: { "x-real-ip": "203.0.113.7", "cf-connecting-ip": "1.1.1.1", "x-forwarded-for": "8.8.8.8, 203.0.113.7" },
      }),
    ).toBe("203.0.113.7");
  });

  it("没有 nginx 时回落到对端地址", () => {
    expect(clientIp({ ip: "10.0.0.2", headers: { "cf-connecting-ip": "1.1.1.1" } })).toBe("10.0.0.2");
  });
});

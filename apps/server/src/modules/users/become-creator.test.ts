import { ForbiddenException } from "@nestjs/common";
import { describe, expect, it, vi } from "vitest";
import type { CasbinService } from "../../common/casbin/casbin.service";
import type { UsersRepository } from "./users.repository";
import { UsersService } from "./users.service";

function setup(roles: string[] = ["user"]) {
  const user = {
    id: "u1",
    username: "alice",
    nickname: "Alice",
    gender: "unknown",
    status: "active",
    createdAt: new Date(),
  };
  const repo = {
    findById: vi.fn(async () => user),
    roleKeysOf: vi.fn(async () => roles),
    grantRole: vi.fn(async () => [...roles, "creator"]),
  };
  const casbin = { reload: vi.fn(async () => undefined) };
  const service = new UsersService(repo as unknown as UsersRepository, casbin as unknown as CasbinService);
  return { service, repo, casbin };
}

describe("UsersService.becomeCreator 邀请码门槛", () => {
  it("未配置邀请码(null)= 开放:直接授予 creator", async () => {
    const { service, repo, casbin } = setup();
    const out = await service.becomeCreator("u1", undefined, null);
    expect(out.roles).toContain("creator");
    expect(repo.grantRole).toHaveBeenCalledWith("u1", "creator");
    expect(casbin.reload).toHaveBeenCalled();
  });

  it("空列表 = 关闭:一律 403,不授予", async () => {
    const { service, repo } = setup();
    await expect(service.becomeCreator("u1", "anything", [])).rejects.toBeInstanceOf(ForbiddenException);
    expect(repo.grantRole).not.toHaveBeenCalled();
  });

  it("配置了邀请码:缺失或错误 403,正确则授予", async () => {
    const { service, repo } = setup();
    await expect(service.becomeCreator("u1", undefined, ["wave-2026"])).rejects.toBeInstanceOf(ForbiddenException);
    await expect(service.becomeCreator("u1", "wrong", ["wave-2026"])).rejects.toBeInstanceOf(ForbiddenException);
    expect(repo.grantRole).not.toHaveBeenCalled();
    const out = await service.becomeCreator("u1", "wave-2026", ["wave-2026"]);
    expect(out.roles).toContain("creator");
  });

  it("已是创作者:幂等返回,不校验邀请码", async () => {
    const { service, repo } = setup(["user", "creator"]);
    const out = await service.becomeCreator("u1", undefined, []);
    expect(out.roles).toContain("creator");
    expect(repo.grantRole).not.toHaveBeenCalled();
  });
});

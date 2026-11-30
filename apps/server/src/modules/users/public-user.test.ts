import { describe, expect, it, vi } from "vitest";
import type { UserRow } from "@actiwave/db";
import type { CasbinService } from "../../common/casbin/casbin.service";
import type { UsersRepository } from "./users.repository";
import { toPublicUser, UsersService } from "./users.service";

/** 对外用户视图的白名单(ADR-066):和契约 PublicUser 的列一致,外加 service 拼上的 roles */
const PUBLIC_KEYS = ["avatarUrl", "gender", "id", "lockedUntil", "loginFailures", "nickname", "roles", "status", "username"];

/** 一整行用户,外加一列契约里没有的字段:模拟以后给 users 表加了内部列 */
function rowWithExtraColumn(): UserRow {
  const row: UserRow = {
    id: "01a00000-0000-7000-8000-000000000001",
    username: "alice",
    passwordHash: "$argon2id$secret",
    nickname: "Alice",
    avatarUrl: null,
    gender: "undisclosed",
    email: "alice@example.com",
    status: "active",
    loginFailures: 0,
    lockedUntil: null,
    createdAt: new Date(),
    updatedAt: new Date(),
  };
  return { ...row, internalNote: "仅服务端" } as UserRow;
}

describe("对外用户视图是白名单(ADR-066)", () => {
  it("toPublicUser 只输出白名单里的列:密码、邮箱、时间戳和新加的列都不出去", () => {
    const out = toPublicUser(rowWithExtraColumn(), ["user"]);
    expect(Object.keys(out).sort()).toEqual(PUBLIC_KEYS);
    expect(out).not.toHaveProperty("internalNote");
    expect(out).not.toHaveProperty("passwordHash");
    expect(out).not.toHaveProperty("email");
  });

  it("getMe(登录与 /users/me 共用)也不带出新加的列", async () => {
    const repo = { findById: vi.fn(async () => rowWithExtraColumn()), roleKeysOf: vi.fn(async () => ["user", "creator"]) };
    const service = new UsersService(repo as unknown as UsersRepository, {} as CasbinService);
    const out = await service.getMe("01a00000-0000-7000-8000-000000000001");
    expect(Object.keys(out).sort()).toEqual(PUBLIC_KEYS);
    expect(out.roles).toEqual(["user", "creator"]);
  });
});

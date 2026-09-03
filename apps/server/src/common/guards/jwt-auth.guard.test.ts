import { describe, expect, it } from "vitest";
import type { ExecutionContext } from "@nestjs/common";
import { ForbiddenException, UnauthorizedException } from "@nestjs/common";
import type { Reflector } from "@nestjs/core";
import type { JwtService } from "@nestjs/jwt";
import type { AuthUser } from "../decorators/current-user.decorator";
import type { UsersService } from "../../modules/users/users.service";
import { JwtAuthGuard } from "./jwt-auth.guard";

interface StubOptions {
  isPublic?: boolean;
  authorization?: string;
  verify?: (token: string) => Promise<{ sub: string }>;
  userById?: AuthUser | null;
}

function makeGuard(opts: StubOptions) {
  const jwt = {
    verifyAsync: opts.verify ?? (async () => ({ sub: "u1" })),
  } as unknown as JwtService;
  const reflector = {
    getAllAndOverride: () => opts.isPublic ?? false,
  } as unknown as Reflector;
  const users = {
    findAuthUserById: async () => opts.userById ?? null,
  } as unknown as UsersService;

  let captured: { user?: AuthUser; headers: Record<string, unknown> } | undefined;
  const context = {
    switchToHttp: () => ({
      getRequest: () => {
        captured = { headers: {} };
        if (opts.authorization !== undefined) {
          captured.headers["authorization"] = opts.authorization;
        }
        return captured;
      },
    }),
    getHandler: () => function handler() {},
    getClass: () => class HandlerClass {},
  } as unknown as ExecutionContext;

  return { guard: new JwtAuthGuard(jwt, reflector, users), context, request: () => captured };
}

const activeUser: AuthUser = {
  id: "u1",
  username: "alice",
  nickname: "Alice",
  avatarUrl: null,
  gender: "undisclosed",
  status: "active",
  roles: ["user"],
};

describe("JwtAuthGuard", () => {
  it("@Public() 路由直接放行", async () => {
    const { guard, context } = makeGuard({ isPublic: true });
    await expect(guard.canActivate(context)).resolves.toBe(true);
  });

  it("缺少 Authorization 头 → 401", async () => {
    const { guard, context } = makeGuard({});
    await expect(guard.canActivate(context)).rejects.toThrow(UnauthorizedException);
  });

  it("令牌验签失败 → 401", async () => {
    const { guard, context } = makeGuard({
      authorization: "Bearer bad-token",
      verify: async () => {
        throw new Error("jwt expired");
      },
    });
    await expect(guard.canActivate(context)).rejects.toThrow(UnauthorizedException);
  });

  it("用户不存在 → 401", async () => {
    const { guard, context } = makeGuard({
      authorization: "Bearer ok",
      userById: null,
    });
    await expect(guard.canActivate(context)).rejects.toThrow(UnauthorizedException);
  });

  it("被封禁用户 → 403", async () => {
    const { guard, context } = makeGuard({
      authorization: "Bearer ok",
      userById: { ...activeUser, status: "banned" },
    });
    await expect(guard.canActivate(context)).rejects.toThrow(ForbiddenException);
  });

  it("认证通过 → request.user 注入用户与角色", async () => {
    const { guard, context, request } = makeGuard({
      authorization: "Bearer ok",
      userById: activeUser,
    });
    await expect(guard.canActivate(context)).resolves.toBe(true);
    expect(request()?.user).toEqual(activeUser);
  });
});

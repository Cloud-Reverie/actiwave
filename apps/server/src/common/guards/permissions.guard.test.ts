import { describe, expect, it } from "vitest";
import type { ExecutionContext } from "@nestjs/common";
import { ForbiddenException } from "@nestjs/common";
import type { Reflector } from "@nestjs/core";
import { PERMISSIONS, type Permission } from "../rbac/permissions";
import type { AuthUser } from "../decorators/current-user.decorator";
import { PermissionsGuard } from "./permissions.guard";

function makeContext(user: AuthUser | undefined) {
  return {
    switchToHttp: () => ({ getRequest: () => ({ user }) }),
    getHandler: () => function handler() {},
    getClass: () => class HandlerClass {},
  } as unknown as ExecutionContext;
}

function makeGuard(required: Permission[] | undefined): PermissionsGuard {
  const reflector = {
    getAllAndOverride: () => required,
  } as unknown as Reflector;
  return new PermissionsGuard(reflector);
}

const user = { roles: ["user"] } as AuthUser;
const creator = { roles: ["user", "creator"] } as AuthUser;
const admin = { roles: ["user", "creator", "admin"] } as AuthUser;

describe("PermissionsGuard", () => {
  it("无 @RequirePermissions 元数据时直接放行", () => {
    expect(makeGuard(undefined).canActivate(makeContext(undefined))).toBe(true);
  });

  it("声明权限且用户满足 → 放行", () => {
    const guard = makeGuard([PERMISSIONS.ProfileUpdateOwn]);
    expect(guard.canActivate(makeContext(user))).toBe(true);
  });

  it("权限不足 → ForbiddenException,报缺失权限", () => {
    const guard = makeGuard([PERMISSIONS.AdminReview]);
    expect(() => guard.canActivate(makeContext(user))).toThrow(ForbiddenException);
    expect(() => guard.canActivate(makeContext(user))).toThrow(/admin:review/);
    expect(makeGuard([PERMISSIONS.AdminReview]).canActivate(makeContext(admin))).toBe(true);
  });

  it("多权限要求须全部满足(跨角色并集)", () => {
    const guard = makeGuard([PERMISSIONS.WorkPublish, PERMISSIONS.AdminUserManage]);
    expect(() => guard.canActivate(makeContext(user))).toThrow(ForbiddenException);
    // 只有 creator 没有 admin → 缺管理权限
    expect(() => guard.canActivate(makeContext(creator))).toThrow(/admin:user:manage/);
    expect(guard.canActivate(makeContext(admin))).toBe(true);
  });

  it("声明了权限但 request.user 缺失(守卫顺序错误)→ 拒绝", () => {
    expect(makeGuard([PERMISSIONS.WorkPublish]).canActivate(makeContext(undefined))).toBe(false);
  });
});

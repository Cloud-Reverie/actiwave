import { describe, expect, it } from "vitest";
import {
  PERMISSIONS,
  ROLE_KEYS,
  permissionsOfRoles,
} from "./permissions";

describe("RBAC 正交三角色", () => {
  it("user 只有消费侧基础权限", () => {
    const perms = permissionsOfRoles([ROLE_KEYS.User]);
    expect(perms.has(PERMISSIONS.ProfileUpdateOwn)).toBe(true);
    expect(perms.size).toBe(1);
  });

  it("creator 有创作权限,无管理权限", () => {
    const perms = permissionsOfRoles([ROLE_KEYS.Creator]);
    expect(perms.has(PERMISSIONS.ProjectCreate)).toBe(true);
    expect(perms.has(PERMISSIONS.WorkPublish)).toBe(true);
    expect(perms.has(PERMISSIONS.AdminReview)).toBe(false);
  });

  it("角色正交:admin 单独持有不含创作/消费权限", () => {
    const adminOnly = permissionsOfRoles([ROLE_KEYS.Admin]);
    expect(adminOnly.has(PERMISSIONS.AdminUserManage)).toBe(true);
    expect(adminOnly.has(PERMISSIONS.AdminReview)).toBe(true);
    expect(adminOnly.has(PERMISSIONS.ProjectCreate)).toBe(false);
    expect(adminOnly.has(PERMISSIONS.ProfileUpdateOwn)).toBe(false);
  });

  it("多角色并存取并集:seed 管理员三角色 = 全部权限", () => {
    const perms = permissionsOfRoles([
      ROLE_KEYS.User,
      ROLE_KEYS.Creator,
      ROLE_KEYS.Admin,
    ]);
    expect(perms.size).toBe(Object.keys(PERMISSIONS).length);
  });

  it("未知角色被忽略", () => {
    const perms = permissionsOfRoles(["ghost", ROLE_KEYS.Admin]);
    expect(perms.size).toBe(Object.keys(PERMISSIONS).length - 3);
  });
});

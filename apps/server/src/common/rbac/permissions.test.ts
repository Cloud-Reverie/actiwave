import { describe, expect, it } from "vitest";
import {
  PERMISSIONS,
  ROLE_KEYS,
  permissionsOfRoles,
} from "./permissions";

describe("RBAC 权限映射", () => {
  it("普通用户拥有创作侧权限,不含管理权限", () => {
    const perms = permissionsOfRoles([ROLE_KEYS.User]);
    expect(perms.has(PERMISSIONS.ProfileUpdateOwn)).toBe(true);
    expect(perms.has(PERMISSIONS.ProjectCreate)).toBe(true);
    expect(perms.has(PERMISSIONS.WorkPublish)).toBe(true);
    expect(perms.has(PERMISSIONS.AdminReview)).toBe(false);
  });

  it("管理员包含普通用户全部权限 + 管理权限", () => {
    const userPerms = permissionsOfRoles([ROLE_KEYS.User]);
    const adminPerms = permissionsOfRoles([ROLE_KEYS.Admin]);
    for (const p of userPerms) {
      expect(adminPerms.has(p)).toBe(true);
    }
    expect(adminPerms.has(PERMISSIONS.AdminUserManage)).toBe(true);
    expect(adminPerms.has(PERMISSIONS.AdminReview)).toBe(true);
  });

  it("未知角色被忽略,多角色权限并集", () => {
    const perms = permissionsOfRoles(["ghost", ROLE_KEYS.Admin]);
    expect(perms.has(PERMISSIONS.AdminReview)).toBe(true);
    expect(perms.size).toBe(5);
  });
});

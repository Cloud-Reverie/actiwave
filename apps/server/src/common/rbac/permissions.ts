/**
 * RBAC 权限点定义(代码即事实源,进库的只有角色)。
 * 约定:`资源:动作[:范围]`,小写冒号分隔。
 * 将来角色/权限复杂化时,把此映射迁入 permissions + role_permissions 表,调用方不变。
 */
export const PERMISSIONS = {
  ProfileUpdateOwn: "profile:update:own",
  ProjectCreate: "project:create",
  WorkPublish: "work:publish",
  AdminUserManage: "admin:user:manage",
  AdminReview: "admin:review",
} as const;

export type Permission = (typeof PERMISSIONS)[keyof typeof PERMISSIONS];

export const ROLE_KEYS = {
  User: "user",
  Admin: "admin",
} as const;

export type RoleKey = (typeof ROLE_KEYS)[keyof typeof ROLE_KEYS];

const USER_PERMISSIONS: readonly Permission[] = [
  PERMISSIONS.ProfileUpdateOwn,
  PERMISSIONS.ProjectCreate,
  PERMISSIONS.WorkPublish,
];

const ADMIN_PERMISSIONS: readonly Permission[] = [
  ...USER_PERMISSIONS,
  PERMISSIONS.AdminUserManage,
  PERMISSIONS.AdminReview,
];

export const ROLE_PERMISSIONS: Record<RoleKey, readonly Permission[]> = {
  [ROLE_KEYS.User]: USER_PERMISSIONS,
  [ROLE_KEYS.Admin]: ADMIN_PERMISSIONS,
};

/** 解析一组角色拥有的全部权限(去重) */
export function permissionsOfRoles(roleKeys: readonly string[]): Set<Permission> {
  const perms = new Set<Permission>();
  for (const key of roleKeys) {
    const mapped = ROLE_PERMISSIONS[key as RoleKey];
    if (mapped) {
      for (const p of mapped) perms.add(p);
    }
  }
  return perms;
}

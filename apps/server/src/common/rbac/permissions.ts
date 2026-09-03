/**
 * RBAC 权限点定义(代码即事实源,进库的只有角色)。
 * 约定:`资源:动作[:范围]`,小写冒号分隔。
 * 角色正交:user(消费)/ creator(创作)/ admin(管理)互不嵌套,
 * 一个账号可同时持有多个角色,权限取并集;seed 管理员带全部三个。
 */
export const PERMISSIONS = {
  ProfileUpdateOwn: "profile:update:own",
  ProjectCreate: "project:create",
  WorkPublish: "work:publish",
  AdminUserManage: "admin:user:manage",
  AdminRoleManage: "admin:role:manage",
  AdminReview: "admin:review",
} as const;

export type Permission = (typeof PERMISSIONS)[keyof typeof PERMISSIONS];

export const ROLE_KEYS = {
  User: "user",
  Creator: "creator",
  Admin: "admin",
} as const;

export type RoleKey = (typeof ROLE_KEYS)[keyof typeof ROLE_KEYS];

export const ROLE_PERMISSIONS: Record<RoleKey, readonly Permission[]> = {
  [ROLE_KEYS.User]: [PERMISSIONS.ProfileUpdateOwn],
  [ROLE_KEYS.Creator]: [PERMISSIONS.ProjectCreate, PERMISSIONS.WorkPublish],
  [ROLE_KEYS.Admin]: [
    PERMISSIONS.AdminUserManage,
    PERMISSIONS.AdminRoleManage,
    PERMISSIONS.AdminReview,
  ],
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

import { SetMetadata } from "@nestjs/common";
import type { Permission } from "../rbac/permissions";

export const REQUIRED_PERMISSIONS_KEY = "requiredPermissions";

/** 声明路由所需权限(全部满足才放行),由全局 PermissionsGuard 执行 */
export const RequirePermissions = (...perms: Permission[]) =>
  SetMetadata(REQUIRED_PERMISSIONS_KEY, perms);

import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Injectable,
} from "@nestjs/common";
import { Reflector } from "@nestjs/core";
import { REQUIRED_PERMISSIONS_KEY } from "../decorators/require-permissions.decorator";
import { permissionsOfRoles, type Permission } from "../rbac/permissions";
import type { AuthUser } from "../decorators/current-user.decorator";

/** 全局授权 Guard:无 @RequirePermissions 元数据时是 no-op;声明了则要求全部满足 */
@Injectable()
export class PermissionsGuard implements CanActivate {
  constructor(private readonly reflector: Reflector) {}

  canActivate(context: ExecutionContext): boolean {
    const required = this.reflector.getAllAndOverride<Permission[]>(
      REQUIRED_PERMISSIONS_KEY,
      [context.getHandler(), context.getClass()],
    );
    if (!required || required.length === 0) return true;

    const user: AuthUser | undefined = context
      .switchToHttp()
      .getRequest()
      .user?.valueOf();
    if (!user) return false;

    const owned = permissionsOfRoles(user.roles);
    const missing = required.filter((p) => !owned.has(p));
    if (missing.length > 0) {
      throw new ForbiddenException(`缺少权限: ${missing.join(", ")}`);
    }
    return true;
  }
}

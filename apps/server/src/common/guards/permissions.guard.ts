import {
  CanActivate,
  ExecutionContext,
  Injectable,
} from "@nestjs/common";
import { Reflector } from "@nestjs/core";
import { PATH_METADATA } from "@nestjs/common/constants";
import { IS_PUBLIC_KEY } from "../decorators/public.decorator";
import type { AuthUser } from "../decorators/current-user.decorator";
import { CasbinService } from "../casbin/casbin.service";

/**
 * 全局授权 Guard(Casbin 驱动):
 * - @Public 路由旁路;其余路由一律 enforce(用户id, 路由模板, HTTP 方法);
 * - 路由模板取自 Nest 元数据(控制器路径 + 处理器路径,含 :param 参数段),
 *   与策略中的 keyMatch2 通配模板同构——不解析原始 URL,无规范化绕过面;
 * - 判定语义:默认拒绝;命中 allow 放行;命中 deny 直接拒绝。
 */
@Injectable()
export class PermissionsGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly casbin: CasbinService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    if (this.reflector.getAllAndOverride<boolean>(IS_PUBLIC_KEY, [
      context.getHandler(),
      context.getClass(),
    ])) {
      return true;
    }

    const request = context.switchToHttp().getRequest();
    const user: AuthUser | undefined = request.user;
    if (!user) return false;

    const pattern = this.routePattern(context);
    return this.casbin.enforce(user.id, pattern, request.method);
  }

  /** /api 前缀 + 控制器路径 + 处理器路径 → 与策略规则同构的路由模板 */
  private routePattern(context: ExecutionContext): string {
    const classPath: string = this.reflector.get(PATH_METADATA, context.getClass()) ?? "";
    const handlerPath: string = this.reflector.get(PATH_METADATA, context.getHandler()) ?? "";
    const segments = ["api", classPath, handlerPath]
      .flatMap((part) => String(part).split("/"))
      .filter((part) => part.length > 0);
    return `/${segments.join("/")}`;
  }
}

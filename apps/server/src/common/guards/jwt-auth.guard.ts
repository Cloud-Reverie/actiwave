import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Injectable,
  UnauthorizedException,
} from "@nestjs/common";
import { Reflector } from "@nestjs/core";
import { JwtService } from "@nestjs/jwt";
import { IS_PUBLIC_KEY } from "../decorators/public.decorator";
import type { AuthUser } from "../decorators/current-user.decorator";
import { UsersService } from "../../modules/users/users.service";

/**
 * 全局认证 Guard:默认所有路由需要 Bearer JWT;
 * @Public() 放行;验签后查库取用户与角色(角色变更即时生效),挂到 request.user。
 */
@Injectable()
export class JwtAuthGuard implements CanActivate {
  constructor(
    private readonly jwt: JwtService,
    private readonly reflector: Reflector,
    private readonly users: UsersService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const isPublic = this.reflector.getAllAndOverride<boolean>(IS_PUBLIC_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    const request = context.switchToHttp().getRequest<RequestWithUser>();
    if (isPublic) {
      // 公开路由:带了有效令牌就顺带挂上用户(如举报记录举报人),无效或缺失一律按游客放行
      const optional = extractBearerToken(request.headers["authorization"]);
      if (optional) {
        try {
          const { sub } = await this.jwt.verifyAsync<{ sub: string }>(optional);
          const user = await this.users.findAuthUserById(sub);
          if (user && user.status !== "banned" && user.status !== "deleted") request.user = user;
        } catch {
          // 游客
        }
      }
      return true;
    }
    const token = extractBearerToken(request.headers["authorization"]);
    if (!token) {
      throw new UnauthorizedException("缺少认证令牌");
    }

    let sub: string;
    try {
      const payload = await this.jwt.verifyAsync<{ sub: string }>(token);
      sub = payload.sub;
    } catch {
      throw new UnauthorizedException("令牌无效或已过期");
    }

    const authUser = await this.users.findAuthUserById(sub);
    if (!authUser) {
      throw new UnauthorizedException("用户不存在");
    }
    if (authUser.status === "banned") {
      throw new ForbiddenException("账号已被封禁");
    }
    // 已删除的账号(ADR-049):残留令牌一律失效
    if (authUser.status === "deleted") {
      throw new UnauthorizedException("账号已删除");
    }

    request.user = authUser satisfies AuthUser;
    return true;
  }
}

type RequestWithUser = {
  headers: Record<string, unknown>;
  user?: AuthUser;
};

function extractBearerToken(header: unknown): string | null {
  if (typeof header !== "string") return null;
  const [scheme, token] = header.split(" ");
  if (scheme?.toLowerCase() !== "bearer" || !token) return null;
  return token;
}

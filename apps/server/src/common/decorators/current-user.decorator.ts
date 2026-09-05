import { createParamDecorator, type ExecutionContext } from "@nestjs/common";
import type { Gender, UserStatus } from "@actiwave/api";

/** 已认证用户(JwtAuthGuard 注入到 request.user) */
export interface AuthUser {
  id: string;
  username: string;
  nickname: string;
  avatarUrl: string | null;
  gender: Gender;
  status: UserStatus;
  /** 角色键列表,如 ["user"] / ["user","admin"] */
  roles: string[];
}

export const CurrentUser = createParamDecorator(
  (_data: unknown, ctx: ExecutionContext): AuthUser => {
    const request = ctx.switchToHttp().getRequest();
    return request.user as AuthUser;
  },
);

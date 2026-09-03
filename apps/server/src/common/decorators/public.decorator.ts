import { SetMetadata } from "@nestjs/common";

export const IS_PUBLIC_KEY = "isPublic";

/** 标记公开路由(全局 JwtAuthGuard 放行);其余路由默认需要登录 */
export const Public = () => SetMetadata(IS_PUBLIC_KEY, true);

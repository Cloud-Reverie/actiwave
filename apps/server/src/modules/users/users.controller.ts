import { Body, Controller, Get, HttpCode, Patch, Post, Query } from "@nestjs/common";
import {
  authCanQuerySchema,
  BecomeCreatorSchema,
  ChangePasswordSchema,
  type BecomeCreatorInput,
  UpdateMeSchema,
  type AuthCanQuery,
  type ChangePasswordInput,
  type CreatorJoin,
  type UpdateMeInput,
} from "@actiwave/api";
import { CurrentUser, type AuthUser } from "../../common/decorators/current-user.decorator";
import { ZodValidationPipe } from "../../common/pipes/zod-validation.pipe";
import { creatorJoinMode } from "./creator-join";
import { UsersService, type PublicUser } from "./users.service";

@Controller("users")
export class UsersController {
  constructor(private readonly users: UsersService) {}

  @Get("me")
  async me(@CurrentUser() user: AuthUser): Promise<PublicUser> {
    return this.users.getMe(user.id);
  }

  /** 自查权限(ADR-012):页面守卫/菜单显隐据此渲染 */
  @Get("can")
  can(
    @CurrentUser() user: AuthUser,
    @Query(new ZodValidationPipe(authCanQuerySchema)) query: AuthCanQuery,
  ): Promise<{ allowed: boolean }> {
    return this.users.can(user.id, query.path, query.method).then((allowed) => ({ allowed }));
  }

  @Patch("me")
  async updateMe(
    @CurrentUser() user: AuthUser,
    @Body(new ZodValidationPipe(UpdateMeSchema)) patch: UpdateMeInput,
  ): Promise<PublicUser> {
    return this.users.updateMe(user.id, patch);
  }

  /** 自助开通创作者现在怎么走:要不要邀请码 */
  @Get("me/become-creator")
  creatorJoin(): CreatorJoin {
    return { mode: creatorJoinMode() };
  }

  /** 自助开通创作者(幂等;配置了邀请码时须提交其一) */
  @Post("me/become-creator")
  async becomeCreator(
    @CurrentUser() user: AuthUser,
    @Body(new ZodValidationPipe(BecomeCreatorSchema)) input: BecomeCreatorInput,
  ): Promise<PublicUser> {
    return this.users.becomeCreator(user.id, input.inviteCode);
  }

  /** 自助改密(ADR-041):验旧密码后更新;旧 token 不主动失效(≤7 天自然过期) */
  @Post("me/password")
  @HttpCode(200)
  async changePassword(
    @CurrentUser() user: AuthUser,
    @Body(new ZodValidationPipe(ChangePasswordSchema)) input: ChangePasswordInput,
  ): Promise<PublicUser> {
    return this.users.changePassword(user.id, input.oldPassword, input.newPassword);
  }
}

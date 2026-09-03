import { Body, Controller, Get, Patch, Post } from "@nestjs/common";
import { UpdateMeSchema, type UpdateMeInput } from "@qianmu/api";
import { CurrentUser, type AuthUser } from "../../common/decorators/current-user.decorator";
import { ZodValidationPipe } from "../../common/pipes/zod-validation.pipe";
import { UsersService, type PublicUser } from "./users.service";

@Controller("users")
export class UsersController {
  constructor(private readonly users: UsersService) {}

  @Get("me")
  async me(@CurrentUser() user: AuthUser): Promise<PublicUser> {
    return this.users.getMe(user.id);
  }

  @Patch("me")
  async updateMe(
    @CurrentUser() user: AuthUser,
    @Body(new ZodValidationPipe(UpdateMeSchema)) patch: UpdateMeInput,
  ): Promise<PublicUser> {
    return this.users.updateMe(user.id, patch);
  }

  /** 自助开通创作者(幂等) */
  @Post("me/become-creator")
  async becomeCreator(@CurrentUser() user: AuthUser): Promise<PublicUser> {
    return this.users.becomeCreator(user.id);
  }
}

import { Body, Controller, Get, Patch } from "@nestjs/common";
import { CurrentUser, type AuthUser } from "../../common/decorators/current-user.decorator";
import { ZodValidationPipe } from "../../common/pipes/zod-validation.pipe";
import { UpdateMeSchema, type UpdateMeInput } from "./dto/update-me.dto";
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
}

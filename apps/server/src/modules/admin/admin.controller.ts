import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Patch,
  Post,
  Query,
} from "@nestjs/common";
import {
  AdminCreateUserSchema,
  AdminUpdateUserSchema,
  AdminUserListQuerySchema,
  type AdminCreateUserInput,
  type AdminUpdateUserInput,
  type AdminUserListQuery,
  type PublicUser,
} from "@qianmu/api";
import { z } from "zod";
import { CurrentUser, type AuthUser } from "../../common/decorators/current-user.decorator";
import { RequirePermissions } from "../../common/decorators/require-permissions.decorator";
import { ZodValidationPipe } from "../../common/pipes/zod-validation.pipe";
import { PERMISSIONS } from "../../common/rbac/permissions";
import { AdminService } from "./admin.service";

/** 管理端用户管理:整组路由要求 admin:user:manage */
@Controller("admin/users")
@RequirePermissions(PERMISSIONS.AdminUserManage)
export class AdminController {
  constructor(private readonly admin: AdminService) {}

  @Get()
  list(
    @Query(new ZodValidationPipe(AdminUserListQuerySchema))
    query: AdminUserListQuery,
  ) {
    return this.admin.list(query);
  }

  @Post()
  create(
    @Body(new ZodValidationPipe(AdminCreateUserSchema))
    input: AdminCreateUserInput,
  ): Promise<PublicUser> {
    return this.admin.create(input);
  }

  @Get(":id")
  get(@Param("id", new ZodValidationPipe(z.uuid())) id: string): Promise<PublicUser> {
    return this.admin.get(id);
  }

  @Patch(":id")
  update(
    @Param("id", new ZodValidationPipe(z.uuid())) id: string,
    @Body(new ZodValidationPipe(AdminUpdateUserSchema)) patch: AdminUpdateUserInput,
    @CurrentUser() user: AuthUser,
  ): Promise<PublicUser> {
    return this.admin.update(id, patch);
  }

  @Delete(":id")
  async remove(
    @Param("id", new ZodValidationPipe(z.uuid())) id: string,
    @CurrentUser() user: AuthUser,
  ): Promise<void> {
    await this.admin.remove(id, user.id);
  }
}

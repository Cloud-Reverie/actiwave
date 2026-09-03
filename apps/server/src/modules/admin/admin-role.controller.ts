import { Body, Controller, Get, Param, Patch } from "@nestjs/common";
import {
  RoleKeySchema,
  RoleUpdateSchema,
  type RoleUpdateInput,
  type RoleView,
} from "@qianmu/api";
import { z } from "zod";
import { RequirePermissions } from "../../common/decorators/require-permissions.decorator";
import { ZodValidationPipe } from "../../common/pipes/zod-validation.pipe";
import { PERMISSIONS } from "../../common/rbac/permissions";
import type { RoleKey } from "../../common/rbac/permissions";
import { AdminService } from "./admin.service";

/**
 * 管理端角色管理:key/权限为代码事实源,仅显示名可改;
 * 新增/删除需要权限体系入库(大演进),暂不开放。
 */
@Controller("admin/roles")
@RequirePermissions(PERMISSIONS.AdminRoleManage)
export class AdminRoleController {
  constructor(private readonly admin: AdminService) {}

  @Get()
  list(): Promise<RoleView[]> {
    return this.admin.listRoles();
  }

  @Get(":key")
  get(
    @Param("key", new ZodValidationPipe(RoleKeySchema)) key: RoleKey,
  ): Promise<RoleView> {
    return this.admin.getRole(key);
  }

  @Patch(":key")
  update(
    @Param("key", new ZodValidationPipe(RoleKeySchema)) key: RoleKey,
    @Body(new ZodValidationPipe(RoleUpdateSchema)) body: RoleUpdateInput,
  ): Promise<RoleView> {
    return this.admin.updateRoleName(key, body);
  }
}

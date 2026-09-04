import { Body, Controller, Delete, Get, Param, Patch, Post, Put } from "@nestjs/common";
import {
  RoleCreateSchema,
  RoleKeySchema,
  RoleRuleCreateSchema,
  RoleRuleUpdateSchema,
  RoleUpdateSchema,
  type RoleCreateInput,
  type RoleDetail,
  type RoleRuleCreateInput,
  type RoleRuleUpdateInput,
  type RoleRule,
  type RoleRulesView,
  type RoleUpdateInput,
  type RoleView,
} from "@qianmu/api";
import { z } from "zod";
import { ZodValidationPipe } from "../../common/pipes/zod-validation.pipe";
import { AdminService } from "./admin.service";

/**
 * 管理端角色管理:key/权限为代码事实源,仅显示名可改;
 * 新增/删除需要权限体系入库(大演进),暂不开放。
 */
@Controller("admin/roles")
/** 授权由全局 CasbinGuard 按路由模板判定(策略:/api/admin/* → admin 角色) */
export class AdminRoleController {
  constructor(private readonly admin: AdminService) {}

  @Get()
  list(): Promise<RoleView[]> {
    return this.admin.listRoles();
  }

  @Post()
  create(
    @Body(new ZodValidationPipe(RoleCreateSchema)) input: RoleCreateInput,
  ): Promise<RoleView> {
    return this.admin.createRole(input);
  }

  @Get(":key")
  get(
    @Param("key", new ZodValidationPipe(z.string().min(1))) key: string,
  ): Promise<RoleDetail> {
    return this.admin.getRole(key);
  }

  @Patch(":key")
  update(
    @Param("key", new ZodValidationPipe(z.string().min(1))) key: string,
    @Body(new ZodValidationPipe(RoleUpdateSchema)) body: RoleUpdateInput,
  ): Promise<RoleDetail> {
    return this.admin.updateRoleName(key, body);
  }

  @Delete(":key")
  async remove(
    @Param("key", new ZodValidationPipe(z.string().min(1))) key: string,
  ): Promise<void> {
    await this.admin.removeRole(key);
  }

  // ---------- 路径规则 ----------

  @Get(":key/rules")
  listRules(@Param("key", new ZodValidationPipe(z.string().min(1))) key: string): Promise<RoleRulesView> {
    return this.admin.listRules(key);
  }

  @Post(":key/rules")
  createRule(
    @Param("key", new ZodValidationPipe(z.string().min(1))) key: string,
    @Body(new ZodValidationPipe(RoleRuleCreateSchema)) input: RoleRuleCreateInput,
  ): Promise<RoleRule> {
    return this.admin.createRule(key, input);
  }

  @Put(":key/rules/:ruleId")
  updateRule(
    @Param("key", new ZodValidationPipe(z.string().min(1))) key: string,
    @Param("ruleId", new ZodValidationPipe(z.uuid())) ruleId: string,
    @Body(new ZodValidationPipe(RoleRuleUpdateSchema)) body: RoleRuleUpdateInput,
  ): Promise<RoleRule> {
    return this.admin.updateRule(key, ruleId, body);
  }

  @Delete(":key/rules/:ruleId")
  async deleteRule(
    @Param("key", new ZodValidationPipe(z.string().min(1))) key: string,
    @Param("ruleId", new ZodValidationPipe(z.uuid())) ruleId: string,
  ): Promise<void> {
    await this.admin.deleteRule(key, ruleId);
  }
}

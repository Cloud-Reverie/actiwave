import { z } from "zod";
import { ROLE_VALUES } from "@qianmu/db";
import { defineEndpoint, type EndpointDef } from "./common";
import { RoleKeySchema } from "./user";

/**
 * 角色域契约。设计边界(ADR-004):权限点为代码常量(server common/rbac),
 * 角色只开放「查看列表 + 改显示名」;key 不可改、新增/删除不开放
 * (空壳角色/级联剥离风险),权限入库属后续大演进。
 */

export const RoleViewSchema = z.object({
  key: RoleKeySchema,
  name: z.string(),
  userCount: z.number().int().nonnegative(),
  permissions: z.array(z.string()),
});
export type RoleView = z.infer<typeof RoleViewSchema>;

export const RoleUpdateSchema = z.object({
  name: z.string().trim().min(1, "名称不能为空").max(32, "最多 32 个字符"),
});
export type RoleUpdateInput = z.infer<typeof RoleUpdateSchema>;

export const roleListEndpoint = defineEndpoint({
  method: "GET",
  path: "/api/admin/roles",
  summary: "角色列表(含用户数与权限点)",
  tag: "管理端",
  auth: true,
  permission: "admin:role:manage",
  response: z.array(RoleViewSchema),
  successStatus: 200,
});

export const roleGetEndpoint = defineEndpoint({
  method: "GET",
  path: "/api/admin/roles/{key}",
  summary: "角色详情",
  tag: "管理端",
  auth: true,
  permission: "admin:role:manage",
  params: { key: RoleKeySchema },
  response: RoleViewSchema,
  successStatus: 200,
  extraErrors: { 404: "角色不存在" },
});

export const roleUpdateEndpoint = defineEndpoint({
  method: "PATCH",
  path: "/api/admin/roles/{key}",
  summary: "修改角色显示名(key 不可改;新增/删除不开放)",
  tag: "管理端",
  auth: true,
  permission: "admin:role:manage",
  params: { key: RoleKeySchema },
  body: RoleUpdateSchema,
  response: RoleViewSchema,
  successStatus: 200,
  extraErrors: { 404: "角色不存在" },
});

export const roleEndpoints: EndpointDef[] = [
  roleListEndpoint,
  roleGetEndpoint,
  roleUpdateEndpoint,
];

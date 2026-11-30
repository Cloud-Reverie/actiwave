import { z } from "zod";
import { ROLE_VALUES } from "@actiwave/db/enums";
import { defineEndpoint, type EndpointDef } from "./common";
import { RoleKeySchema } from "./user";

/**
 * 角色域契约(动态 RBAC):角色与路径规则均为数据库数据,支持增删改查。
 * 不变量:① key 创建后不可改;② 系统角色(user/creator/admin)不可删;
 * ③ 删除角色前提是 userCount=0;④ 规则 pattern 必须以 /api/ 开头;
 * ⑤ deny 优先于 allow(UI 需标注慎用);⑥ 用户↔角色绑定在用户管理侧,不在本域。
 */

export const RoleViewSchema = z.object({
  // 动态 RBAC:角色 key 是数据(含 UI 创建的自定义角色),不再限定系统枚举
  key: z.string(),
  name: z.string(),
  isSystem: z.boolean(),
  userCount: z.number().int().nonnegative(),
  // 直接上级角色(ADR-009 角色层级,代码声明;空 = 无继承)。仅展示,层级管理 UI 暂不做
  inherits: z.array(z.string()),
});
export type RoleView = z.infer<typeof RoleViewSchema>;

export const RoleCreateSchema = z.object({
  key: z
    .string()
    .regex(
      /^[a-z][a-z0-9_-]{1,31}$/,
      "标识须为 2-32 位小写字母开头的字母/数字/下划线/连字符",
    ),
  name: z.string().trim().min(1, "名称不能为空").max(32, "最多 32 个字符"),
  // 直接上级角色(ADR-011 层级入库):创建即声明继承;须为已存在角色,服务端防环
  inherits: z.array(z.string().trim().min(1)).optional(),
});
export type RoleCreateInput = z.infer<typeof RoleCreateSchema>;

export const RoleUpdateSchema = z
  .object({
    name: z.string().trim().min(1, "名称不能为空").max(32, "最多 32 个字符").optional(),
    inherits: z.array(z.string().trim().min(1)).optional(),
  })
  .refine((v) => v.name !== undefined || v.inherits !== undefined, {
    message: "至少提供 name 或 inherits 之一",
  });
export type RoleUpdateInput = z.infer<typeof RoleUpdateSchema>;

/** 一条路径规则(effect=deny 优先于 allow,UI 须标注慎用) */
export const RoleRuleSchema = z.object({
  id: z.uuid(),
  pattern: z.string(),
  method: z.string(),
  effect: z.enum(["allow", "deny"]),
});
export type RoleRule = z.infer<typeof RoleRuleSchema>;

/** 角色详情 = 视图 + 绑定的路径规则(含 id,供增删改) */
export const RoleDetailSchema = RoleViewSchema.extend({
  rules: z.array(RoleRuleSchema),
});
export type RoleDetail = z.infer<typeof RoleDetailSchema>;

export const HTTP_METHODS = [
  "GET",
  "POST",
  "PUT",
  "PATCH",
  "DELETE",
  "*",
] as const;

export const RoleRuleCreateSchema = z.object({
  // 路径可以是 API(/api/…)也可以是页面(/admin、/create 等,ADR-012:页面访问同表管理)
  pattern: z.string().trim().regex(/^\//, "路径必须以 / 开头"),
  method: z.enum(HTTP_METHODS),
  effect: z.enum(["allow", "deny"]),
});
export type RoleRuleCreateInput = z.infer<typeof RoleRuleCreateSchema>;

export const RoleRuleUpdateSchema = RoleRuleCreateSchema;
export type RoleRuleUpdateInput = RoleRuleCreateInput;

/** 一个上级角色的规则块(继承而来,只读;规则在该角色页维护) */
export const InheritedRulesSchema = z.object({
  key: z.string(),
  rules: z.array(RoleRuleSchema),
});
export type InheritedRules = z.infer<typeof InheritedRulesSchema>;

/** 规则页视图:自有规则(可编辑)+ 沿继承链取得的上级规则(只读,自近及远) */
export const RoleRulesViewSchema = z.object({
  rules: z.array(RoleRuleSchema),
  inherited: z.array(InheritedRulesSchema),
});
export type RoleRulesView = z.infer<typeof RoleRulesViewSchema>;

// ---------- 端点对象 ----------

export const roleListEndpoint = defineEndpoint({
  method: "GET",
  path: "/api/admin/roles",
  summary: "角色列表(含用户数)",
  tag: "管理端",
  auth: true,
  response: z.array(RoleViewSchema),
  successStatus: 200,
});

export const roleCreateEndpoint = defineEndpoint({
  method: "POST",
  path: "/api/admin/roles",
  summary: "新建角色(key 不可改;可声明继承)",
  tag: "管理端",
  auth: true,
  body: RoleCreateSchema,
  response: RoleViewSchema,
  successStatus: 201,
  extraErrors: { 409: "角色标识已被占用" },
});

export const roleGetEndpoint = defineEndpoint({
  method: "GET",
  path: "/api/admin/roles/{key}",
  summary: "角色详情(含绑定规则)",
  tag: "管理端",
  auth: true,
  params: { key: z.string() },
  response: RoleDetailSchema,
  successStatus: 200,
  extraErrors: { 404: "角色不存在" },
});

export const roleUpdateEndpoint = defineEndpoint({
  method: "PATCH",
  path: "/api/admin/roles/{key}",
  summary: "修改角色显示名/继承(key 不可改)",
  tag: "管理端",
  auth: true,
  params: { key: z.string() },
  body: RoleUpdateSchema,
  response: RoleDetailSchema,
  successStatus: 200,
  extraErrors: { 400: "继承关系非法(不存在/成环)", 404: "角色不存在" },
});

export const roleDeleteEndpoint = defineEndpoint({
  method: "DELETE",
  path: "/api/admin/roles/{key}",
  summary: "删除角色(系统角色不可删;须无用户绑定)",
  tag: "管理端",
  auth: true,
  params: { key: z.string() },
  successStatus: 200,
  extraErrors: { 400: "系统角色不可删或仍有用户绑定", 404: "角色不存在" },
});

export const roleRulesListEndpoint = defineEndpoint({
  method: "GET",
  path: "/api/admin/roles/{key}/rules",
  summary: "角色路径规则列表(含继承链上的上级规则)",
  tag: "管理端",
  auth: true,
  params: { key: z.string() },
  response: RoleRulesViewSchema,
  successStatus: 200,
  extraErrors: { 404: "角色不存在" },
});

export const roleRuleCreateEndpoint = defineEndpoint({
  method: "POST",
  path: "/api/admin/roles/{key}/rules",
  summary: "新增角色路径规则",
  tag: "管理端",
  auth: true,
  params: { key: z.string() },
  body: RoleRuleCreateSchema,
  response: RoleRuleSchema,
  successStatus: 201,
});

export const roleRuleUpdateEndpoint = defineEndpoint({
  method: "PUT",
  path: "/api/admin/roles/{key}/rules/{ruleId}",
  summary: "更新角色路径规则(整体替换)",
  tag: "管理端",
  auth: true,
  params: {
    key: RoleKeySchema,
    ruleId: z.uuid(),
  },
  body: RoleRuleUpdateSchema,
  response: RoleRuleSchema,
  successStatus: 200,
  extraErrors: { 404: "规则不存在" },
});

export const roleRuleDeleteEndpoint = defineEndpoint({
  method: "DELETE",
  path: "/api/admin/roles/{key}/rules/{ruleId}",
  summary: "删除角色路径规则",
  tag: "管理端",
  auth: true,
  params: {
    key: RoleKeySchema,
    ruleId: z.uuid(),
  },
  successStatus: 200,
  extraErrors: { 404: "规则不存在" },
});

export const roleEndpoints: EndpointDef[] = [
  roleListEndpoint,
  roleCreateEndpoint,
  roleGetEndpoint,
  roleUpdateEndpoint,
  roleDeleteEndpoint,
  roleRulesListEndpoint,
  roleRuleCreateEndpoint,
  roleRuleUpdateEndpoint,
  roleRuleDeleteEndpoint,
];

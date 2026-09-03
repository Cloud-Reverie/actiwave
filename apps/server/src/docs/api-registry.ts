import {
  AdminCreateUserSchema,
  AdminUpdateUserSchema,
  AdminUserFilterable,
  AdminUserListQuerySchema,
  AdminUserPageSchema,
  AuthResultSchema,
  LoginSchema,
  PublicUserSchema,
  RegisterSchema,
  UpdateMeSchema,
  type FieldFilterConfig,
} from "@qianmu/api";
import { z } from "zod";

/**
 * API 路由注册表:文档的唯一声明处。
 * schema 全部来自 @qianmu/api 契约(单源),这里只描述「路径 × 方法 × 校验」的接线;
 * spec 由 openapi.ts 从本表自动组装,新增接口 = 在契约里加 schema + 在这里加一行。
 * ⚠️ 漏登记/死条目会被 test/docs.e2e 的路由漂移检查拦下(fastify onRoute 实采比对)。
 */
export interface ApiRouteDoc {
  method: "GET" | "POST" | "PATCH" | "DELETE";
  /** 含 /api 前缀的完整路径;路径参数写 {id} */
  path: string;
  summary: string;
  tag: "健康检查" | "认证" | "用户" | "管理端";
  /** 需要 Bearer 登录 */
  auth?: boolean;
  /** 需要的权限点(与 common/rbac 一致) */
  permission?: string;
  params?: Record<string, z.ZodType>;
  query?: z.ZodType;
  body?: z.ZodType;
  response?: z.ZodType;
  successStatus?: number;
  /** 除 400/401/403 外的额外错误码 → 说明 */
  extraErrors?: Record<number, string>;
  /** 列表过滤白名单:渲染 filters 参数的字段/操作符文档,并生成组件 schema */
  filterFields?: { component: string; config: Record<string, FieldFilterConfig> };
}

const healthResponse = z.object({ ok: z.boolean(), service: z.string() });

export const API_ROUTES: ApiRouteDoc[] = [
  {
    method: "GET",
    path: "/api/health",
    summary: "健康检查",
    tag: "健康检查",
    response: healthResponse,
    successStatus: 200,
  },
  {
    method: "POST",
    path: "/api/auth/register",
    summary: "注册(成功即登录,默认 user 角色)",
    tag: "认证",
    body: RegisterSchema,
    response: AuthResultSchema,
    successStatus: 201,
    extraErrors: { 409: "用户名已被占用" },
  },
  {
    method: "POST",
    path: "/api/auth/login",
    summary: "登录",
    tag: "认证",
    body: LoginSchema,
    response: AuthResultSchema,
    successStatus: 200,
    extraErrors: { 401: "用户名或密码错误" },
  },
  {
    method: "GET",
    path: "/api/users/me",
    summary: "当前用户信息",
    tag: "用户",
    auth: true,
    response: PublicUserSchema,
    successStatus: 200,
  },
  {
    method: "PATCH",
    path: "/api/users/me",
    summary: "修改当前用户资料",
    tag: "用户",
    auth: true,
    body: UpdateMeSchema,
    response: PublicUserSchema,
    successStatus: 200,
  },
  {
    method: "POST",
    path: "/api/users/me/become-creator",
    summary: "自助开通创作者(幂等)",
    tag: "用户",
    auth: true,
    response: PublicUserSchema,
    successStatus: 201,
  },
  {
    method: "GET",
    path: "/api/admin/users",
    summary: "用户分页列表",
    tag: "管理端",
    auth: true,
    permission: "admin:user:manage",
    query: AdminUserListQuerySchema,
    response: AdminUserPageSchema,
    successStatus: 200,
    filterFields: { component: "AdminUserFilterFields", config: AdminUserFilterable },
  },
  {
    method: "POST",
    path: "/api/admin/users",
    summary: "新建用户",
    tag: "管理端",
    auth: true,
    permission: "admin:user:manage",
    body: AdminCreateUserSchema,
    response: PublicUserSchema,
    successStatus: 201,
    extraErrors: { 409: "用户名已被占用" },
  },
  {
    method: "GET",
    path: "/api/admin/users/{id}",
    summary: "用户详情",
    tag: "管理端",
    auth: true,
    permission: "admin:user:manage",
    params: { id: z.uuid() },
    response: PublicUserSchema,
    successStatus: 200,
    extraErrors: { 404: "用户不存在" },
  },
  {
    method: "PATCH",
    path: "/api/admin/users/{id}",
    summary: "修改用户(资料/状态/角色整体替换/重置密码)",
    tag: "管理端",
    auth: true,
    permission: "admin:user:manage",
    params: { id: z.uuid() },
    body: AdminUpdateUserSchema,
    response: PublicUserSchema,
    successStatus: 200,
    extraErrors: { 404: "用户不存在" },
  },
  {
    method: "DELETE",
    path: "/api/admin/users/{id}",
    summary: "删除用户(不可自删)",
    tag: "管理端",
    auth: true,
    permission: "admin:user:manage",
    params: { id: z.uuid() },
    successStatus: 200,
    extraErrors: { 400: "不能删除当前登录的账号", 404: "用户不存在" },
  },
];

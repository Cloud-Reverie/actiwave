import type { InferSelectModel } from "drizzle-orm";
import type { users } from "@actiwave/db";
import { GENDER_VALUES, ROLE_VALUES, USER_STATUS_VALUES } from "@actiwave/db/enums";
import { z } from "zod";
import { publicUserColumns } from "./table-views.gen";
import {
  defineEndpoint,
  createFilteredSchema,
  createListQuerySchema,
  optionalText,
  type EndpointDef,
  type FieldFilterConfig,
  type Filtered,
  type ListFilterCondition,
  type Paged,
  type PaginationQuery,
} from "./common";

/**
 * 用户域契约:枚举转发、用户视图、认证请求、自助资料、管理端用户管理。
 */

// ---------- 枚举与基础 ----------

// 值元组源头在 @actiwave/db(表定义同源);此处转发,前端统一只认 @actiwave/api
export { GENDER_VALUES, ROLE_VALUES, USER_STATUS_VALUES };
export const GenderSchema = z.enum(GENDER_VALUES);
export type Gender = z.infer<typeof GenderSchema>;

export const UserStatusSchema = z.enum(USER_STATUS_VALUES);
export type UserStatus = z.infer<typeof UserStatusSchema>;

// 动态 RBAC(ADR-008/011):角色 key 是数据(roles 表),不再是封闭枚举;
// ROLE_VALUES 仅作 UI 初始展示/排序参考,输入与响应位置一律放开为 string
export const RoleKeySchema = z.string().trim().min(1);
export type RoleKey = z.infer<typeof RoleKeySchema>;

/** 用户名:2-32 位,字母/数字/下划线/中文 */
export const UsernameSchema = z
  .string()
  .trim()
  .regex(
    /^[A-Za-z0-9_\u4e00-\u9fa5]{2,32}$/,
    "用户名须为 2-32 位字母、数字、下划线或中文",
  );

// ---------- 响应模型 ----------

/**
 * 对外暴露的用户视图:白名单,只列允许发给前端的列(ADR-066),roles 来自 user_roles 关联(service 拼装)。
 * 给 users 表加列默认不外露;要外露时这里、src/derive/table-views.ts 与 server 的 toPublicUser 一起加。
 * 取自表的列由 drizzle-zod 在构建期派生(src/derive/table-views.ts → table-views.gen.ts,P-115):
 * 存储改列名/可空性时,派生测试与这里的类型注解都会报错;运行时不加载表定义。
 * ⚠️ 类型必须走 InferSelectModel + Pick 的「惰性别名」并显式注解 schema:
 * TS 对「const = 复杂表达式」的声明发射会急切求值 drizzle-zod 的条件类型并劣化成
 * ZodType<Buffer>(实测,见 pitfalls.md P-11),别名则原样发射、消费方编译期才解析。
 * 请求 DTO(Register/Login/UpdateMe)不派生:那是接口策略,不是表的镜像。
 */
export type PublicUser = Pick<
  InferSelectModel<typeof users>,
  "id" | "username" | "nickname" | "avatarUrl" | "gender" | "status" | "loginFailures" | "lockedUntil"
> & { roles: string[] };

export const PublicUserSchema: z.ZodType<PublicUser> = publicUserColumns
  // 时间列经 JSON 变 ISO 字符串,而 drizzle-zod 派生 z.date():preprocess 归一回 Date
  // (锁定用户的 lockedUntil 有值时才触发,admin 本人恒 null 故登录路径此前未暴露)
  .extend({
    lockedUntil: z.preprocess(
      (v) => (typeof v === "string" ? new Date(v) : v),
      z.date().nullable(),
    ),
  })
  .extend({ roles: z.array(z.string()) });

export const AuthResultSchema = z.object({
  user: PublicUserSchema,
  accessToken: z.string(),
  tokenType: z.literal("Bearer"),
});
export type AuthResult = z.infer<typeof AuthResultSchema>;

// ---------- 请求 DTO ----------

export const RegisterSchema = z.object({
  username: UsernameSchema,
  password: z.string().min(8, "密码至少 8 位").max(128),
  nickname: optionalText(32),
  avatarUrl: z.url().nullable().optional(),
  gender: GenderSchema.optional(),
});
export type RegisterInput = z.infer<typeof RegisterSchema>;
/** 表单侧字段类型(schema 含 transform 时输入≠输出,react-hook-form 用输入型) */
export type RegisterFormValues = z.input<typeof RegisterSchema>;

/** 登录只做非空校验,避免泄漏"该用户名存在与否" */
export const LoginSchema = z.object({
  username: z.string().trim().min(1),
  password: z.string().min(1),
});
export type LoginInput = z.infer<typeof LoginSchema>;

/** PATCH /users/me 请求体:至少提供其中一个字段 */
export const UpdateMeSchema = z
  .object({
    nickname: optionalText(32),
    avatarUrl: z.url().nullable().optional(),
    gender: GenderSchema.optional(),
  })
  .refine((v) => Object.values(v).some((x) => x !== undefined), {
    message: "至少提供一个要更新的字段",
  });
export type UpdateMeInput = z.infer<typeof UpdateMeSchema>;

// ---------- 管理端(admin:user:manage) ----------

/** POST /admin/users:管理员建号,密码必填,roles 缺省 ["user"] */
export const AdminCreateUserSchema = z.object({
  username: UsernameSchema,
  password: z.string().min(8, "密码至少 8 位").max(128),
  nickname: optionalText(32),
  avatarUrl: z.url().nullable().optional(),
  gender: GenderSchema.optional(),
  status: UserStatusSchema.optional(),
  roles: z.array(RoleKeySchema).optional(),
});
export type AdminCreateUserInput = z.infer<typeof AdminCreateUserSchema>;

/**
 * PATCH /admin/users/:id:资料 + 状态 + 角色整体替换;
 * password 提供则重置(留空不发该字段)。至少提供一个字段。
 */
export const AdminUpdateUserSchema = z
  .object({
    nickname: optionalText(32),
    avatarUrl: z.url().nullable().optional(),
    gender: GenderSchema.optional(),
    status: UserStatusSchema.optional(),
    roles: z.array(RoleKeySchema).optional(),
    password: z.string().min(8, "密码至少 8 位").max(128).optional(),
  })
  .refine((v) => Object.values(v).some((x) => x !== undefined), {
    message: "至少提供一个要更新的字段",
  });
export type AdminUpdateUserInput = z.infer<typeof AdminUpdateUserSchema>;

/**
 * GET /admin/users 查询:列表模板实例(分页 + 字段过滤白名单)。
 * 白名单同时导出为数据(AdminUserFilterable),供 API 文档自动生成字段/操作符说明。
 * ⚠️ 类型用惰性别名 + 显式注解 schema(P-11,见 PublicUserSchema 处说明)。
 */
export const AdminUserFilterable = {
  username: { ops: ["eq", "like"], value: z.string() },
  nickname: { ops: ["like"], value: z.string() },
  status: { ops: ["eq", "ne", "in"], value: UserStatusSchema },
  gender: { ops: ["eq"], value: GenderSchema },
} satisfies Record<string, FieldFilterConfig>;

export type AdminUserFilterField = keyof typeof AdminUserFilterable;
export type AdminUserListQuery = PaginationQuery & {
  filters?: ListFilterCondition<AdminUserFilterField>[];
};

export const AdminUserListQuerySchema: z.ZodType<AdminUserListQuery> =
  createListQuerySchema(AdminUserFilterable);

/** GET /admin/users 响应:Filtered 模板 = 分页信封 + 过滤元数据(可用字段/实际生效) */
export const AdminUserPageSchema: z.ZodType<Filtered<PublicUser, AdminUserFilterField>> =
  createFilteredSchema(AdminUserFilterable, PublicUserSchema);
export type AdminUserPage = Filtered<PublicUser, AdminUserFilterField>;

// ---------- 端点对象(路径 + 方法 + schema 聚合;server 文档/漂移检查与 client 路径均由此取) ----------

export const authRegisterEndpoint = defineEndpoint({
  method: "POST",
  path: "/api/auth/register",
  summary: "注册(成功即登录,默认 user 角色)",
  tag: "认证",
  body: RegisterSchema,
  response: AuthResultSchema,
  successStatus: 201,
  extraErrors: { 409: "用户名已被占用" },
});

export const authLoginEndpoint = defineEndpoint({
  method: "POST",
  path: "/api/auth/login",
  summary: "登录(连续失败 5 次锁 15 分钟,ADR-041)",
  tag: "认证",
  body: LoginSchema,
  response: AuthResultSchema,
  successStatus: 200,
  extraErrors: {
    401: "用户名或密码错误",
    429: "连续失败过多,账号已锁定",
  },
});

export const meEndpoint = defineEndpoint({
  method: "GET",
  path: "/api/users/me",
  summary: "当前用户信息",
  tag: "用户",
  auth: true,
  response: PublicUserSchema,
  successStatus: 200,
});

export const updateMeEndpoint = defineEndpoint({
  method: "PATCH",
  path: "/api/users/me",
  summary: "修改当前用户资料",
  tag: "用户",
  auth: true,
  body: UpdateMeSchema,
  response: PublicUserSchema,
  successStatus: 200,
});

/** POST /users/me/become-creator:服务端配置了邀请码时必须提交其一 */
export const BecomeCreatorSchema = z
  .object({ inviteCode: z.string().trim().max(64).optional() })
  .default({});
export type BecomeCreatorInput = z.infer<typeof BecomeCreatorSchema>;

/**
 * 自助开通创作者现在怎么走(ADR-093,「开始创作」的开通页按它显示):
 * code = 要填邀请码;open = 不用邀请码;closed = 没有开放,只能由管理员开通
 */
export const CreatorJoinSchema = z.object({ mode: z.enum(["code", "open", "closed"]) });
export type CreatorJoin = z.infer<typeof CreatorJoinSchema>;

export const creatorJoinEndpoint = defineEndpoint({
  method: "GET",
  path: "/api/users/me/become-creator",
  summary: "自助开通创作者现在怎么走",
  tag: "用户",
  auth: true,
  response: CreatorJoinSchema,
  successStatus: 200,
});

export const becomeCreatorEndpoint = defineEndpoint({
  method: "POST",
  path: "/api/users/me/become-creator",
  summary: "自助开通创作者(幂等;服务端可要求邀请码)",
  tag: "用户",
  auth: true,
  body: BecomeCreatorSchema,
  response: PublicUserSchema,
  successStatus: 201,
});

/** POST /users/me/password:自助改密(ADR-041;旧 token 不失效,7 天自然过期) */
export const ChangePasswordSchema = z.object({
  oldPassword: z.string().min(1),
  newPassword: z.string().min(8, "密码至少 8 位").max(128),
});
export type ChangePasswordInput = z.infer<typeof ChangePasswordSchema>;

export const changePasswordEndpoint = defineEndpoint({
  method: "POST",
  path: "/api/users/me/password",
  summary: "修改自己的密码(验旧密码)",
  tag: "用户",
  auth: true,
  body: ChangePasswordSchema,
  response: PublicUserSchema,
  successStatus: 200,
  extraErrors: { 400: "原密码不正确" },
});

/** 自查单条路径权限(ADR-012):页面守卫/菜单显隐据此渲染,判定本体仍是 Casbin 策略 */
export const authCanQuerySchema = z.object({
  path: z.string().trim().regex(/^\//, "path 须以 / 开头"),
  method: z.string().trim().min(1).default("GET"),
});
export type AuthCanQuery = z.infer<typeof authCanQuerySchema>;

export const AuthCanResponseSchema = z.object({ allowed: z.boolean() });
export type AuthCanResponse = z.infer<typeof AuthCanResponseSchema>;

export const authCanEndpoint = defineEndpoint({
  method: "GET",
  path: "/api/users/can",
  summary: "自查:当前用户对给定路径+方法是否有权限",
  tag: "用户",
  auth: true,
  query: authCanQuerySchema,
  response: AuthCanResponseSchema,
  successStatus: 200,
});

export const adminUserListEndpoint = defineEndpoint({
  method: "GET",
  path: "/api/admin/users",
  summary: "用户分页列表",
  tag: "管理端",
  auth: true,
  query: AdminUserListQuerySchema,
  response: AdminUserPageSchema,
  successStatus: 200,
  filterFields: {
    component: "AdminUserFilterFields",
    config: AdminUserFilterable,
  },
});

export const adminUserCreateEndpoint = defineEndpoint({
  method: "POST",
  path: "/api/admin/users",
  summary: "新建用户",
  tag: "管理端",
  auth: true,
  body: AdminCreateUserSchema,
  response: PublicUserSchema,
  successStatus: 201,
  extraErrors: { 409: "用户名已被占用" },
});

export const adminUserGetEndpoint = defineEndpoint({
  method: "GET",
  path: "/api/admin/users/{id}",
  summary: "用户详情",
  tag: "管理端",
  auth: true,
  params: { id: z.uuid() },
  response: PublicUserSchema,
  successStatus: 200,
  extraErrors: { 404: "用户不存在" },
});

export const adminUserUpdateEndpoint = defineEndpoint({
  method: "PATCH",
  path: "/api/admin/users/{id}",
  summary: "修改用户(资料/状态/角色整体替换/重置密码)",
  tag: "管理端",
  auth: true,
  params: { id: z.uuid() },
  body: AdminUpdateUserSchema,
  response: PublicUserSchema,
  successStatus: 200,
  extraErrors: { 404: "用户不存在" },
});

export const adminUserUnlockEndpoint = defineEndpoint({
  method: "POST",
  path: "/api/admin/users/{id}/unlock",
  summary: "解锁账号(清失败计数与锁定期;ADR-041 防爆破配套)",
  tag: "管理端",
  auth: true,
  params: { id: z.uuid() },
  response: PublicUserSchema,
  successStatus: 200,
  extraErrors: { 404: "用户不存在" },
});

export const adminUserDeleteEndpoint = defineEndpoint({
  method: "DELETE",
  path: "/api/admin/users/{id}",
  summary: "删除用户(不可自删)",
  tag: "管理端",
  auth: true,
  params: { id: z.uuid() },
  successStatus: 200,
  extraErrors: { 400: "不能删除当前登录的账号", 404: "用户不存在" },
});

/** 用户域全部端点;新端点在此登记(漂移测试双向比对 server 实际路由) */
export const userEndpoints: EndpointDef[] = [
  authRegisterEndpoint,
  authLoginEndpoint,
  meEndpoint,
  updateMeEndpoint,
  creatorJoinEndpoint,
  becomeCreatorEndpoint,
  changePasswordEndpoint,
  authCanEndpoint,
  adminUserListEndpoint,
  adminUserCreateEndpoint,
  adminUserGetEndpoint,
  adminUserUpdateEndpoint,
  adminUserUnlockEndpoint,
  adminUserDeleteEndpoint,
];

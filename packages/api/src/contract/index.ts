import { createSelectSchema } from "drizzle-zod";
import type { InferSelectModel } from "drizzle-orm";
import { GENDER_VALUES, ROLE_VALUES, USER_STATUS_VALUES, users } from "@qianmu/db";
import { z } from "zod";

/**
 * API 契约层:前后端共享的唯一事实源。
 * server 用她校验请求,前端用她推导类型、校验表单与响应。
 * 依赖全部 Node 安全(zod / drizzle-zod / @qianmu/db,无 react)——
 * 默认导出可被 server 生产镜像直接 require(pitfalls.md P-06),浏览器内容只在 client/react 子路径。
 */

// ---------- 枚举与基础 ----------

// 值元组源头在 @qianmu/db(表定义同源);此处转发,前端统一只认 @qianmu/api
export { GENDER_VALUES, ROLE_VALUES, USER_STATUS_VALUES };
export const GenderSchema = z.enum(GENDER_VALUES);
export type Gender = z.infer<typeof GenderSchema>;

export const UserStatusSchema = z.enum(USER_STATUS_VALUES);
export type UserStatus = z.infer<typeof UserStatusSchema>;

export const RoleKeySchema = z.enum(ROLE_VALUES);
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
 * 对外暴露的用户视图:存储行剥掉内部字段,roles 来自 user_roles 关联(service 拼装)。
 * 运行时 schema 用 drizzle-zod 从表派生(存储改列名/可空性,这里运行/编译期即报错)。
 * ⚠️ 类型必须走 InferSelectModel + Omit 的「惰性别名」并显式注解 schema:
 * TS 对「const = 复杂表达式」的声明发射会急切求值 drizzle-zod 的条件类型并劣化成
 * ZodType<Buffer>(实测),别名则原样发射、消费方编译期才解析(结果正确)。
 * 请求 DTO(Register/Login/UpdateMe)不派生:那是接口策略,不是表的镜像。
 */
export type PublicUser = Omit<
  InferSelectModel<typeof users>,
  "passwordHash" | "email" | "createdAt" | "updatedAt"
> & { roles: string[] };

export const PublicUserSchema: z.ZodType<PublicUser> = createSelectSchema(users)
  .omit({
    passwordHash: true,
    email: true,
    createdAt: true,
    updatedAt: true,
  })
  .extend({ roles: z.array(z.string()) });

export const AuthResultSchema = z.object({
  user: PublicUserSchema,
  accessToken: z.string(),
  tokenType: z.literal("Bearer"),
});
export type AuthResult = z.infer<typeof AuthResultSchema>;

// ---------- 请求 DTO ----------

/**
 * 可选非空文本:表单未填时给的是空串而非 undefined,统一归一为 undefined。
 * 用 transform 而非 preprocess,保证输入/输出类型一致(react-hook-form 泛型友好)。
 */
const optionalText = (max: number) =>
  z
    .string()
    .trim()
    .max(max, `最多 ${max} 个字符`)
    .optional()
    .transform((v) => (v === "" ? undefined : v));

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

// ---------- 分页(通用件) ----------

/**
 * 分页查询参数(query 里是字符串,服务端 coerce;含默认值)。
 * 列表有筛选条件时用 .extend() 叠加,不另起炉灶。
 */
export const PaginationQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(10),
});
export type PaginationQuery = z.infer<typeof PaginationQuerySchema>;

/** 分页响应信封:items 的元素 schema 按列表注入 */
export interface Paged<T> {
  items: T[];
  total: number;
  page: number;
  pageSize: number;
}

export const PagedSchema = <T extends z.ZodType>(
  item: T,
): z.ZodType<Paged<z.output<T>>> =>
  z.object({
    items: z.array(item),
    total: z.number().int().nonnegative(),
    page: z.number().int().min(1),
    pageSize: z.number().int().min(1),
  });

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

/** GET /admin/users 分页参数:暂无筛选,直接用通用件 */
export const AdminUserListQuerySchema = PaginationQuerySchema;
export type AdminUserListQuery = PaginationQuery;

/** GET /admin/users 响应 */
export const AdminUserPageSchema: z.ZodType<Paged<PublicUser>> =
  PagedSchema(PublicUserSchema);
export type AdminUserPage = Paged<PublicUser>;

// ---------- 路径 ----------

export const API_PREFIX = "/api";

export const apiPaths = {
  register: `${API_PREFIX}/auth/register`,
  login: `${API_PREFIX}/auth/login`,
  me: `${API_PREFIX}/users/me`,
  becomeCreator: `${API_PREFIX}/users/me/become-creator`,
  adminUsers: `${API_PREFIX}/admin/users`,
  adminUser: (id: string) => `${API_PREFIX}/admin/users/${id}`,
} as const;

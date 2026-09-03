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

/** 列表过滤(通用件) ---------- */

export const FILTER_OPERATIONS = [
  "eq",
  "ne",
  "gt",
  "gte",
  "lt",
  "lte",
  "like",
  "in",
  "isNull",
] as const;
export type FilterOperation = (typeof FILTER_OPERATIONS)[number];

/** 单条过滤条件;value 由字段白名单里的 schema 在运行时校验 */
export interface ListFilterCondition<F extends string = string> {
  field: F;
  op: FilterOperation;
  value?: unknown;
}

/** 字段过滤配置:允许的操作符 + 值的 schema */
export interface FieldFilterConfig {
  ops: readonly FilterOperation[];
  value: z.ZodType;
}

/** 白名单 → JSON 安全元数据(ops + 值的 JSON Schema);响应元数据与文档共用 */
export function serializeFilterable<F extends Record<string, FieldFilterConfig>>(
  filterable: F,
): Record<keyof F, { ops: FilterOperation[]; valueSchema: Record<string, unknown> }> {
  return Object.fromEntries(
    Object.entries(filterable).map(([field, conf]) => [
      field,
      {
        ops: [...conf.ops],
        valueSchema: z.toJSONSchema(conf.value, {
          io: "input",
          unrepresentable: "any",
        }) as Record<string, unknown>,
      },
    ]),
  ) as Record<keyof F, { ops: FilterOperation[]; valueSchema: Record<string, unknown> }>;
}

/** 条件数组 schema:field ∈ 白名单、op ∈ 字段允许集、value 按字段 schema 校验 */
function createFilterConditionsSchema<
  F extends Record<string, FieldFilterConfig>,
>(filterable: F): z.ZodType<ListFilterCondition<keyof F & string>[]> {
  const keys = Object.keys(filterable) as [string, ...string[]];
  const condition = z
    .object({
      field: z.enum(keys),
      op: z.enum(FILTER_OPERATIONS),
      value: z.unknown().optional(),
    })
    .superRefine((val, ctx) => {
      const conf = filterable[val.field];
      if (!conf) {
        ctx.addIssue({
          code: "custom",
          message: `未知过滤字段:${val.field}`,
          path: ["field"],
        });
        return;
      }
      if (!conf.ops.includes(val.op)) {
        ctx.addIssue({
          code: "custom",
          message: `字段 ${val.field} 不支持操作符 ${val.op}`,
          path: ["op"],
        });
        return;
      }
      if (val.op === "isNull") return;
      const valueSchema =
        val.op === "in" ? z.array(conf.value).min(1).max(1000) : conf.value;
      const result = valueSchema.safeParse(val.value);
      if (!result.success) {
        for (const issue of result.error.issues) {
          ctx.addIssue({
            code: "custom",
            message: `字段 ${val.field} 的值不合法:${issue.message}`,
            path: ["value"],
          });
        }
      }
    });
  return condition.array().max(10, "最多 10 个过滤条件");
}

/**
 * 列表查询模板 = 分页 + 过滤(多条件 AND 语义)。
 * filters 以 JSON 字符串挂在 query 上:
 *   ?filters=[{"field":"username","op":"like","value":"x"}]
 * 字段白名单即契约:未声明字段 / 未授权操作符 / 值类型不符全部 400。
 */
export function createListQuerySchema<
  F extends Record<string, FieldFilterConfig>,
>(
  filterable: F,
): z.ZodType<PaginationQuery & { filters?: ListFilterCondition<keyof F & string>[] }> {
  return PaginationQuerySchema.extend({
    filters: z
      .string()
      .optional()
      .transform((s, ctx): unknown => {
        if (s === undefined || s === "") return undefined;
        try {
          return JSON.parse(s);
        } catch {
          ctx.addIssue({ code: "custom", message: "filters 必须是合法 JSON" });
          return z.NEVER;
        }
      })
      .pipe(createFilterConditionsSchema(filterable).optional()),
  });
}

/**
 * 列表响应模板 Filtered<T> = Paged 信封 + 过滤元数据:
 * - availableFilters:字段白名单(ops + 值 JSON Schema),调用方据此渲染过滤 UI / 对照;
 * - appliedFilters:本次实际生效的条件(服务端回显),供客户端展示已选条件。
 */
export interface Filtered<T, F extends string = string> extends Paged<T> {
  availableFilters: Record<
    F,
    { ops: FilterOperation[]; valueSchema: Record<string, unknown> }
  >;
  appliedFilters: ListFilterCondition<F>[];
}

export function createFilteredSchema<
  F extends Record<string, FieldFilterConfig>,
  T extends z.ZodType,
>(
  filterable: F,
  item: T,
): z.ZodType<Filtered<z.output<T>, keyof F & string>> {
  const metaSchema = z.object({
    ops: z.array(z.enum(FILTER_OPERATIONS)),
    valueSchema: z.record(z.string(), z.unknown()),
  });
  return z.object({
    items: z.array(item),
    total: z.number().int().nonnegative(),
    page: z.number().int().min(1),
    pageSize: z.number().int().min(1),
    availableFilters: z.record(
      z.enum(Object.keys(filterable) as [string, ...string[]]),
      metaSchema,
    ),
    appliedFilters: createFilterConditionsSchema(filterable),
  });
}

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
 * ⚠️ 类型用惰性别名 + 显式注解(见 PublicUserSchema 处的 P-11 说明)。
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

import { z } from "zod";

/**
 * API 契约层:前后端共享的唯一事实源。
 * server 用她校验请求,前端用她推导类型、校验表单与响应。
 * 只依赖 zod —— Node 侧(server)可安全引用(@qianmu/api/contract)。
 */

// ---------- 枚举与基础 ----------

// 值元组是枚举的源头(readonly tuple):server 的 pgEnum、前端的选择器都从这里取
export const GENDER_VALUES = [
  "male",
  "female",
  "other",
  "undisclosed",
] as const;
export const GenderSchema = z.enum(GENDER_VALUES);
export type Gender = z.infer<typeof GenderSchema>;

export const USER_STATUS_VALUES = ["active", "banned"] as const;
export const UserStatusSchema = z.enum(USER_STATUS_VALUES);
export type UserStatus = z.infer<typeof UserStatusSchema>;

/** 用户名:2-32 位,字母/数字/下划线/中文 */
export const UsernameSchema = z
  .string()
  .trim()
  .regex(
    /^[A-Za-z0-9_\u4e00-\u9fa5]{2,32}$/,
    "用户名须为 2-32 位字母、数字、下划线或中文",
  );

// ---------- 响应模型 ----------

/** 对外暴露的用户视图(永不含 passwordHash) */
export const PublicUserSchema = z.object({
  id: z.uuid(),
  username: z.string(),
  nickname: z.string(),
  avatarUrl: z.url().nullable(),
  gender: GenderSchema,
  status: UserStatusSchema,
  roles: z.array(z.string()),
});
export type PublicUser = z.infer<typeof PublicUserSchema>;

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

// ---------- 路径 ----------

export const API_PREFIX = "/api";

export const apiPaths = {
  register: `${API_PREFIX}/auth/register`,
  login: `${API_PREFIX}/auth/login`,
  me: `${API_PREFIX}/users/me`,
  becomeCreator: `${API_PREFIX}/users/me/become-creator`,
} as const;

import { z } from "zod";

/** 用户名:2-32 位,字母/数字/下划线/中文 */
export const UsernameSchema = z
  .string()
  .trim()
  .regex(
    /^[A-Za-z0-9_\u4e00-\u9fa5]{2,32}$/,
    "用户名须为 2-32 位字母、数字、下划线或中文",
  );

export const RegisterSchema = z.object({
  username: UsernameSchema,
  password: z.string().min(8, "密码至少 8 位").max(128),
  nickname: z.string().trim().min(1).max(32).optional(),
  avatarUrl: z.url().nullable().optional(),
  gender: z.enum(["male", "female", "other", "undisclosed"]).optional(),
});

export type RegisterInput = z.infer<typeof RegisterSchema>;

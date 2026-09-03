import { z } from "zod";

/** 登录只做非空校验,避免泄漏"该用户名存在与否" */
export const LoginSchema = z.object({
  username: z.string().trim().min(1),
  password: z.string().min(1),
});

export type LoginInput = z.infer<typeof LoginSchema>;

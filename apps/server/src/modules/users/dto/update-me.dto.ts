import { z } from "zod";

/** PATCH /users/me 请求体:至少提供其中一个字段 */
export const UpdateMeSchema = z
  .object({
    nickname: z.string().trim().min(1).max(32).optional(),
    avatarUrl: z.url().nullable().optional(),
    gender: z.enum(["male", "female", "other", "undisclosed"]).optional(),
  })
  .refine(
    (v) => Object.values(v).some((x) => x !== undefined),
    { message: "至少提供一个要更新的字段" },
  );

export type UpdateMeInput = z.infer<typeof UpdateMeSchema>;

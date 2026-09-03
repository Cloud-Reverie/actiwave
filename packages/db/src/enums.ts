/**
 * 枚举值的唯一源头:DB pgEnum 与 API zod 契约都从这里展开。
 * (readonly tuple:pgEnum 展开成可变元组,z.enum 直接吃 readonly)
 */
export const GENDER_VALUES = [
  "male",
  "female",
  "other",
  "undisclosed",
] as const;
export const USER_STATUS_VALUES = ["active", "banned"] as const;
/** 角色 key 与 roles 表 seed 值一致(server 的角色→权限映射在 common/rbac) */
export const ROLE_VALUES = ["user", "creator", "admin"] as const;

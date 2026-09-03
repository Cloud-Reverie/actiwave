import {
  pgEnum,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uuid,
} from "drizzle-orm/pg-core";
import { GENDER_VALUES, USER_STATUS_VALUES } from "@qianmu/api";
import { uuidv7 } from "uuidv7";

/** 主键统一 UUIDv7(时间有序,利于索引局部性),由应用侧生成 */
const id = () =>
  uuid("id")
    .primaryKey()
    .$defaultFn(() => uuidv7());

// 枚举值以 @qianmu/api 契约为单源(readonly tuple 展开成 pgEnum 需要的可变元组)
export const genderEnum = pgEnum("gender", [...GENDER_VALUES]);
export const userStatusEnum = pgEnum("user_status", [...USER_STATUS_VALUES]);

/** RBAC 角色。MVP 两个:user / admin;权限点在代码里映射,见 common/rbac */
export const roles = pgTable("roles", {
  id: id(),
  key: text("key").notNull().unique(),
  name: text("name").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
});

export const users = pgTable("users", {
  id: id(),
  /** 登录标识,全局唯一;email 后续启用(找回密码/通知) */
  username: text("username").notNull().unique(),
  passwordHash: text("password_hash").notNull(),
  nickname: text("nickname").notNull(),
  avatarUrl: text("avatar_url"),
  gender: genderEnum("gender").notNull().default("undisclosed"),
  email: text("email"),
  status: userStatusEnum("status").notNull().default("active"),
  createdAt: timestamp("created_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
});

export const userRoles = pgTable(
  "user_roles",
  {
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    roleId: uuid("role_id")
      .notNull()
      .references(() => roles.id, { onDelete: "cascade" }),
    grantedAt: timestamp("granted_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.userId, t.roleId] })],
);

export type UserRow = typeof users.$inferSelect;
export type NewUserRow = typeof users.$inferInsert;
export type RoleRow = typeof roles.$inferSelect;

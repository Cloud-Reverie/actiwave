import {
  boolean,
  pgEnum,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uuid,
} from "drizzle-orm/pg-core";
import { GENDER_VALUES, USER_STATUS_VALUES } from "./enums";
import { uuidv7 } from "uuidv7";

/** 主键统一 UUIDv7(时间有序,利于索引局部性),由应用侧生成 */
const id = () =>
  uuid("id")
    .primaryKey()
    .$defaultFn(() => uuidv7());

// 枚举值以本包 enums.ts 为唯一源头
export const genderEnum = pgEnum("gender", [...GENDER_VALUES]);
export const userStatusEnum = pgEnum("user_status", [...USER_STATUS_VALUES]);

/** RBAC 角色。角色→权限的映射在 server 的 common/rbac,不在存储层 */
export const roles = pgTable("roles", {
  id: id(),
  key: text("key").notNull().unique(),
  name: text("name").notNull(),
  /** 系统角色(user/creator/admin):代码引用其 key,不可删除 */
  isSystem: boolean("is_system").notNull().default(false),
  createdAt: timestamp("created_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
});

/**
 * Casbin 策略行(仅 p,路径规则;用户↔角色绑定的事实源是 user_roles 表)。
 * 列对应模型 p = sub, obj, act, eft。
 */
export const casbinRule = pgTable("casbin_rule", {
  id: id(),
  ptype: text("ptype").notNull(),
  v0: text("v0").notNull(),
  v1: text("v1").notNull(),
  v2: text("v2").notNull(),
  v3: text("v3").notNull().default("allow"),
  v4: text("v4"),
  v5: text("v5"),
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

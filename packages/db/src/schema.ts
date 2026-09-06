import {
  boolean,
  index,
  integer,
  jsonb,
  pgEnum,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";
import {
  ASSET_KIND_VALUES,
  ASSET_STATUS_VALUES,
  CODEX_ENTITY_TYPE_VALUES,
  GENDER_VALUES,
  PROJECT_STATUS_VALUES,
  PROJECT_VISIBILITY_VALUES,
  REVISION_SOURCE_VALUES,
  USER_STATUS_VALUES,
} from "./enums";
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

// ---------- 内容域(创作端,c_ 前缀;ADR-015) ----------
// 设计原则:doc JSONB 是事实源(对应 @actiwave/dsl 子 schema);slug/name/title 是抽取列
// (列表页/UNIQUE 索引用),CHECK 约束锁两源一致;平台配置(风格/生成参数)是固定列;
// 玩法变量集整读整写 → variables jsonb 单列,不拆行表。

export const projectStatusEnum = pgEnum("project_status", [...PROJECT_STATUS_VALUES]);
export const projectVisibilityEnum = pgEnum("project_visibility", [...PROJECT_VISIBILITY_VALUES]);
export const codexEntityTypeEnum = pgEnum("codex_entity_type", [...CODEX_ENTITY_TYPE_VALUES]);
export const assetKindEnum = pgEnum("asset_kind", [...ASSET_KIND_VALUES]);
export const assetStatusEnum = pgEnum("asset_status", [...ASSET_STATUS_VALUES]);
export const revisionSourceEnum = pgEnum("revision_source", [...REVISION_SOURCE_VALUES]);

/** 项目实体行。premise=叙事根;style_*=视觉锚点;gen_*=生成参数;variables=玩法变量声明集 */
export const cProjects = pgTable("c_projects", {
  id: id(),
  ownerId: uuid("owner_id")
    .notNull()
    .references(() => users.id, { onDelete: "cascade" }),
  title: text("title").notNull(),
  synopsis: text("synopsis"),
  coverAssetId: uuid("cover_asset_id"), // 不 FK assets:互相引用成环,应用层校验
  premise: text("premise").notNull().default(""),
  stylePrompt: text("style_prompt").notNull().default(""),
  styleRefAssetId: uuid("style_ref_asset_id"),
  genResolution: text("gen_resolution"),
  genMaxShotMs: integer("gen_max_shot_ms"),
  genModel: text("gen_model"),
  variables: jsonb("variables").notNull().default([]), // VariableDecl[](DSL schema 校验)
  status: projectStatusEnum("status").notNull().default("draft"),
  visibility: projectVisibilityEnum("visibility").notNull().default("private"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

/** 设定集实体卡:一卡一行,type 开放枚举;doc = EntityCard(事实源) */
export const cCodexEntities = pgTable(
  "c_codex_entities",
  {
    id: id(),
    projectId: uuid("project_id")
      .notNull()
      .references(() => cProjects.id, { onDelete: "cascade" }),
    type: codexEntityTypeEnum("type").notNull(),
    slug: text("slug").notNull(),
    name: text("name").notNull(),
    doc: jsonb("doc").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex("c_codex_project_slug").on(t.projectId, t.slug)],
);

/** 分支图:一项目一张(1:1),project_id 即主键;doc = Graph。
 *  layout = 画布视图态(节点坐标/边出发点偏好),与内容(doc)分列(ADR-016);
 *  version = 乐观锁(仅结构保存 +1;布局自动保存不动它,baseVersion=0 约定"尚无图")。 */
export const cStoryboardMaps = pgTable("c_storyboard_maps", {
  projectId: uuid("project_id")
    .primaryKey()
    .references(() => cProjects.id, { onDelete: "cascade" }),
  doc: jsonb("doc").notNull(),
  layout: jsonb("layout"),
  version: integer("version").notNull().default(1),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

/** 分镜场景:一行一条;doc = Shot(beats 时间轴,事实源) */
export const cShots = pgTable(
  "c_shots",
  {
    id: id(),
    projectId: uuid("project_id")
      .notNull()
      .references(() => cProjects.id, { onDelete: "cascade" }),
    slug: text("slug").notNull(),
    title: text("title"),
    doc: jsonb("doc").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex("c_shots_project_slug").on(t.projectId, t.slug)],
);

/** 资产元数据:文件本体在对象存储;生成状态/provenance 属平台侧(不进 DSL) */
export const cAssets = pgTable(
  "c_assets",
  {
    id: id(),
    projectId: uuid("project_id")
      .notNull()
      .references(() => cProjects.id, { onDelete: "cascade" }),
    kind: assetKindEnum("kind").notNull(),
    storageKey: text("storage_key").notNull(),
    status: assetStatusEnum("status").notNull().default("pending"),
    provenance: jsonb("provenance"),
    meta: jsonb("meta"),
    createdBy: uuid("created_by").references(() => users.id),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("c_assets_project_status").on(t.projectId, t.status)],
);

/** 编辑历史:整项目快照,append-only;保留策略(每项目 200 条/90 天)由清理任务执行 */
export const cProjectHistory = pgTable(
  "c_project_history",
  {
    id: id(),
    projectId: uuid("project_id")
      .notNull()
      .references(() => cProjects.id, { onDelete: "cascade" }),
    doc: jsonb("doc").notNull(),
    source: revisionSourceEnum("source").notNull(),
    createdBy: uuid("created_by").references(() => users.id),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("c_history_project_time").on(t.projectId, t.createdAt)],
);

/** 发布版本:bundle 快照(自包含),append-only 永不删除 */
export const cProjectVersions = pgTable(
  "c_project_versions",
  {
    id: id(),
    projectId: uuid("project_id")
      .notNull()
      .references(() => cProjects.id, { onDelete: "cascade" }),
    version: integer("version").notNull(),
    bundle: jsonb("bundle").notNull(),
    changelog: text("changelog"),
    publishedBy: uuid("published_by").references(() => users.id),
    publishedAt: timestamp("published_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex("c_versions_project_version").on(t.projectId, t.version)],
);

export type CProjectRow = typeof cProjects.$inferSelect;
export type CCodexEntityRow = typeof cCodexEntities.$inferSelect;
export type CStoryboardMapRow = typeof cStoryboardMaps.$inferSelect;
export type CShotRow = typeof cShots.$inferSelect;
export type CAssetRow = typeof cAssets.$inferSelect;
export type CProjectHistoryRow = typeof cProjectHistory.$inferSelect;
export type CProjectVersionRow = typeof cProjectVersions.$inferSelect;

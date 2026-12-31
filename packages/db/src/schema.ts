import {
  bigserial,
  boolean,
  check,
  date,
  bigint,
  index,
  integer,
  jsonb,
  pgEnum,
  pgTable,
  primaryKey,
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
  type AnyPgColumn,
} from "drizzle-orm/pg-core";
import { sql } from "drizzle-orm";
import {
  ASSET_FOLDER_KIND_VALUES,
  BUDGET_MODE_VALUES,
  BLOB_STATE_VALUES,
  AI_LEDGER_STATUS_VALUES,
  AI_CALL_ORIGIN_VALUES,
  ASSET_KIND_VALUES,
  ASSET_SOURCE_VALUES,
  ASSET_STATUS_VALUES,
  CODEX_ENTITY_TYPE_VALUES,
  EXPORT_STATUS_VALUES,
  EXPORT_TARGET_VALUES,
  GENDER_VALUES,
  LOCALIZATION_KIND_VALUES,
  LOCALIZATION_ORIGIN_VALUES,
  GENERATION_EXECUTION_STATUS_VALUES,
  LLM_MODALITY_VALUES,
  AI_CREDIT_MOVE_KIND_VALUES,
  AI_FUSE_VALUES,
  AI_INITIATOR_VALUES,
  AI_POOL_PERIOD_VALUES,
  AI_POOL_SOURCE_VALUES,
  PROJECT_STATUS_VALUES,
  PROJECT_VISIBILITY_VALUES,
  REVISION_SOURCE_VALUES,
  USER_STATUS_VALUES,
  REPORT_REASON_VALUES,
  REPORT_STATUS_VALUES,
  ASSISTANT_THREAD_STATUS_VALUES,
  ASSISTANT_MESSAGE_ROLE_VALUES,
  ASSISTANT_RUN_STATUS_VALUES,
  ASSISTANT_CHANGESET_STATUS_VALUES,
  ASSISTANT_MODE_VALUES,
} from "./enums";
import { uuidv7 } from "uuidv7";
import type { PriceTable, PriceUsage } from "./price";

/** 主键统一 UUIDv7(时间有序,利于索引局部性),由应用侧生成 */
const id = () =>
  uuid("id")
    .primaryKey()
    .$defaultFn(() => uuidv7());

// 枚举值以本包 enums.ts 为唯一源头
export const genderEnum = pgEnum("gender", [...GENDER_VALUES]);
export const generationExecutionStatusEnum = pgEnum("generation_execution_status", [...GENERATION_EXECUTION_STATUS_VALUES]);
export const blobStateEnum = pgEnum('blob_state', [...BLOB_STATE_VALUES]);
export const budgetModeEnum = pgEnum('budget_mode', [...BUDGET_MODE_VALUES]);
export const aiLedgerStatusEnum = pgEnum('ai_ledger_status', [...AI_LEDGER_STATUS_VALUES]);
export const aiCallOriginEnum = pgEnum('ai_call_origin', [...AI_CALL_ORIGIN_VALUES]);
export const aiInitiatorEnum = pgEnum('ai_initiator', [...AI_INITIATOR_VALUES]);
export const aiPoolPeriodEnum = pgEnum('ai_pool_period', [...AI_POOL_PERIOD_VALUES]);
export const aiPoolSourceEnum = pgEnum('ai_pool_source', [...AI_POOL_SOURCE_VALUES]);
export const aiCreditMoveKindEnum = pgEnum('ai_credit_move_kind', [...AI_CREDIT_MOVE_KIND_VALUES]);
export const aiFuseEnum = pgEnum('ai_fuse', [...AI_FUSE_VALUES]);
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

/**
 * 服务心跳(服务监控,ADR-036):一实例一行 upsert 当前态(无历史堆积)。
 * 通道按各服务约束:agent 直写共享 DB;builder 经 server HTTP ping 代写;
 * server 实时自采 / web 被 server 探活,均不落此表。
 * host/proc 形状权威源 = @actiwave/api contract/monitor.ts(HostMetrics/ProcMetrics)。
 */
export const serviceHeartbeats = pgTable(
  "service_heartbeats",
  {
    id: id(),
    /** 服务名:agent / builder */
    app: text("app").notNull(),
    /** 实例名(默认 os.hostname();未来多实例区分) */
    instance: text("instance").notNull(),
    host: jsonb("host").notNull(),
    proc: jsonb("proc").notNull(),
    /**
     * 启动状态(内容迁移的开放闸门):starting 启动中 / waiting 等待开放 / open 已开放。
     * 心跳在启动的最前面就开始跳;切换脚本按「这次启动之后写的、状态是 waiting」确认 agent 和导出服务起来了。旧版本不写,为 null
     */
    state: text("state"),
    seenAt: timestamp("seen_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex("service_heartbeats_app_instance").on(t.app, t.instance)],
);

/**
 * 一次性内容迁移的完成记录(ADR-079)。表名和每一行的含义随服务器上部署脚本的那次重装定下,之后不改:
 * 一行 = 一次已经提交的内容迁移(id 是迁移的名字);opened_at = 新版本确认正常之后写下的开放标记,写之前 server 只答健康检查、
 * agent 和导出服务不领任务。装在服务器上的部署脚本自带的兜底检查只问「这张表在不在、有没有行」。
 */
export const contentMigrations = pgTable("content_migrations", {
  id: text("id").primaryKey(),
  completedAt: timestamp("completed_at", { withTimezone: true }).notNull().defaultNow(),
  openedAt: timestamp("opened_at", { withTimezone: true }),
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
  /** 连续登录失败次数(ADR-041 防爆破;成功登录清零) */
  loginFailures: integer("login_failures").notNull().default(0),
  /** 锁定期限(ADR-041):status=locked 时有值;到期后下次登录懒解锁 */
  lockedUntil: timestamp("locked_until", { withTimezone: true }),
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

export const exportStatusEnum = pgEnum("export_status", [...EXPORT_STATUS_VALUES]);
export const exportTargetEnum = pgEnum("export_target", [...EXPORT_TARGET_VALUES]);
export const projectStatusEnum = pgEnum("project_status", [...PROJECT_STATUS_VALUES]);
export const projectVisibilityEnum = pgEnum("project_visibility", [...PROJECT_VISIBILITY_VALUES]);
export const codexEntityTypeEnum = pgEnum("codex_entity_type", [...CODEX_ENTITY_TYPE_VALUES]);
export const assetKindEnum = pgEnum("asset_kind", [...ASSET_KIND_VALUES]);
export const assetStatusEnum = pgEnum("asset_status", [...ASSET_STATUS_VALUES]);
export const assetSourceEnum = pgEnum("asset_source", [...ASSET_SOURCE_VALUES]);
export const assetFolderKindEnum = pgEnum("asset_folder_kind", [...ASSET_FOLDER_KIND_VALUES]);
export const revisionSourceEnum = pgEnum("revision_source", [...REVISION_SOURCE_VALUES]);
export const llmModalityEnum = pgEnum("llm_modality", [...LLM_MODALITY_VALUES]);

/** 项目实体行。premise=叙事根;style_*=视觉锚点;gen_*=生成参数;variables=玩法变量声明集 */
export const cProjects = pgTable("c_projects", {
  id: id(),
    revision: integer("revision").notNull().default(1),
    publishedVersion: integer("published_version").notNull().default(0),
  ownerId: uuid("owner_id")
    .notNull()
    .references(() => users.id, { onDelete: "cascade" }),
  title: text("title").notNull(),
  synopsis: text("synopsis"),
  coverAssetId: uuid("cover_asset_id"), // 不 FK assets:互相引用成环,应用层校验
  /** 标题图(作品名的位图字,透明底;ADR-073):主菜单用它代替标题文字;不 FK,理由同封面 */
  titleImageAssetId: uuid("title_image_asset_id"),
  /** 标题画面的视频与配乐(ADR-102):主菜单用视频代替封面、循环放配乐,两样各放各的;不 FK,理由同封面 */
  titleVideoAssetId: uuid("title_video_asset_id"),
  titleMusicAssetId: uuid("title_music_asset_id"),
  premise: text("premise").notNull().default(""),
  stylePrompt: text("style_prompt").notNull().default(""),
  styleRefAssetId: uuid("style_ref_asset_id"),
  genResolution: text("gen_resolution"),
  genMaxShotMs: integer("gen_max_shot_ms"),
  genModel: text("gen_model"),
  /** 旁白音色 id(ADR-058,如 minimax:Chinese (Mandarin)_Male_Announcer);null=未设置,旁白不配音 */
  narratorVoice: text("narrator_voice"),
  variables: jsonb("variables").notNull().default([]), // VariableDecl[](DSL schema 校验)
  /** 选角卡(ADR-028/039):dsl ProjectSelection;null=未配置(直进第一条线;多线时校验拦);单主角也可配(1 候选) */
  selection: jsonb("selection"),
  status: projectStatusEnum("status").notNull().default("draft"),
  visibility: projectVisibilityEnum("visibility").notNull().default("private"),
  /** 开放改编开关:true=消费端可见「我要改编」,他人可复制本作品 */
  allowRemix: boolean("allow_remix").notNull().default(false),
  /** 改编来源快照 { projectId, title, authorNickname };快照而非 FK:源改名/删除不影响展示,查询零 join */
  remixSource: jsonb("remix_source"),
  /** 管理员下架(ADR-049 举报处理):非空时作者不能再发布,需管理员解除 */
  takenDownAt: timestamp("taken_down_at", { withTimezone: true }),
  takedownReason: text("takedown_reason"),
  /** 作品主题(ADR-053):@actiwave/theme ThemeSpec,读写都经 normalizeTheme;null=默认「凌波」,存量零迁移 */
  theme: jsonb("theme"),
  /** 剧情回廊设置(ADR-053):开关(默认开启)与剧透档位 hidden / names / open */
  gallery: jsonb("gallery").notNull().default({ enabled: true, spoiler: "hidden" }),
  /** 图鉴的自定义名称(ADR-063 C3):{ title?, character?, item?, scene?, custom? },每项 ≤ 8 字,读写经 normalizeCodexLabels;null=全用默认名 */
  codexLabels: jsonb("codex_labels"),
  /** 章节(ADR-064 D5):@actiwave/dsl Chapter[],顺序即章序;随修改作品接口整体写入;null=没有章节 */
  chapters: jsonb("chapters"),
  /**
   * 语言设置(ADR-074):@actiwave/dsl ProjectLanguages { source, targets[{ lang, live }] },读经 readLanguages;
   * null = 只有中文原文,存量零迁移
   */
  languages: jsonb("languages"),
  /**
   * 作品生成默认(分镜改版第 2B 期):@actiwave/api ProjectGenDefaults { videoModelKey?, resolution?, promptModelKey? },
   * 一部作品定一次;拍上单独选的(画布板 beats[].gen)优先,都没定时用后台路由。读写经 readGenDefaults。
   */
  genDefaults: jsonb("gen_defaults").notNull().default({}),
  /** 概览「下一步」记着的两件事(ADR-094):创作者跳过的步骤、上次把草稿从头试玩的时间;其余进度都从作品内容算。@actiwave/api ProjectGuide,读经 readProjectGuide */
  guide: jsonb("guide").notNull().default({}),
  /** 新手示例(ADR-094):管理员选的一部公开作品,第一次进「我的作品」的人点开就得到自己的一份。最多一部 */
  sample: boolean("sample").notNull().default(false),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [uniqueIndex("c_projects_sample").on(t.sample).where(sql`${t.sample}`)]);

export const localizationKindEnum = pgEnum("localization_kind", [...LOCALIZATION_KIND_VALUES]);
export const localizationOriginEnum = pgEnum("localization_origin", [...LOCALIZATION_ORIGIN_VALUES]);

/**
 * 作品内容的译文(ADR-074):一种语言的一个条目一行,key 是 dsl l10nKey 拼出的条目位置。
 * text:value = 译文,source = 翻译时的原文(与当前原文不一致 = 原文已改);
 * media:key = asset/<原资产 id>,value = 语言版本资产 id,speech = 这个版本带说话声(跟随配音设置);
 * voice:配音(第 4 期起),voice = { asset, text }。
 * 原文与结构只有一份(c_projects 等表),这里只存与原文不同的地方;作品删除时一起删
 */
export const cLocalizations = pgTable(
  "c_localizations",
  {
    id: id(),
    projectId: uuid("project_id")
      .notNull()
      .references(() => cProjects.id, { onDelete: "cascade" }),
    lang: text("lang").notNull(),
    key: text("key").notNull(),
    kind: localizationKindEnum("kind").notNull().default("text"),
    value: text("value").notNull(),
    source: text("source"),
    voice: jsonb("voice"),
    speech: boolean("speech").notNull().default(false),
    origin: localizationOriginEnum("origin").notNull().default("human"),
    reviewed: boolean("reviewed").notNull().default(false),
    updatedBy: uuid("updated_by").references(() => users.id, { onDelete: "set null" }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex("c_localizations_entry").on(t.projectId, t.lang, t.key)],
);
export type LocalizationRow = typeof cLocalizations.$inferSelect;

/**
 * 在凌波 Wiki 里没找到答案的问题(ADR-094):小秘书翻了 Wiki 没找到的记下来,后台看着补内容。
 * 只记问题本身,不记对话;人删号后问题留着,不再对得上人。handledAt = 管理员处理过了
 */
export const cWikiQuestions = pgTable(
  "c_wiki_questions",
  {
    id: id(),
    userId: uuid("user_id").references(() => users.id, { onDelete: "set null" }),
    question: text("question").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    handledAt: timestamp("handled_at", { withTimezone: true }),
  },
  (t) => [index("c_wiki_questions_created").on(t.createdAt)],
);

/** 我的主题预设(ADR-053 T7):创作者个人收藏的主题,跨作品复用;theme = ThemeSpec(写入前 normalizeTheme) */
export const cThemePresets = pgTable(
  "c_theme_presets",
  {
    id: id(),
    ownerId: uuid("owner_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    theme: jsonb("theme").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("c_theme_presets_owner").on(t.ownerId, t.createdAt)],
);

/** 设定集实体卡:一卡一行,type 开放枚举;doc = EntityCard(事实源) */
export const cCodexEntities = pgTable(
  "c_codex_entities",
  {
    id: id(),
    revision: integer("revision").notNull().default(1),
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

/** 剧情线画卷背景的资产引用(形状同 @actiwave/dsl StorylineBackdrop;db 不依赖 dsl,这里只写类型) */
export interface StorylineBackdropRef { landscape: { assetId: string }; portrait?: { assetId: string } }

/** 剧情流分支图(ADR-028):一线一行 (project_id, storyline_slug);doc = Graph。
 *  旧数据(一项目一行)迁移 0013 归一 storyline_slug='main'。
 *  layout = 画布视图态(节点坐标/边出发点偏好),与内容(doc)分列(ADR-016);
 *  version = 乐观锁(仅结构保存 +1;布局自动保存不动它,baseVersion=0 约定"尚无图")。 */
export const cStoryboardMaps = pgTable(
  "c_storyboard_maps",
  {
    projectId: uuid("project_id")
      .notNull()
      .references(() => cProjects.id, { onDelete: "cascade" }),
    /** 剧情流 slug(= dsl Storyline.id;同 shot slug 一样是引用锚) */
    storylineSlug: text("storyline_slug").notNull().default("main"),
    title: text("title").notNull().default("主线"),
    doc: jsonb("doc").notNull(),
    layout: jsonb("layout"),
    /** 画卷背景(ADR-063 C9):回廊底层全景,外观,与 doc 分列;null=没有,回廊退回纹样包全景或封面虚化 */
    backdrop: jsonb("backdrop").$type<StorylineBackdropRef>(),
    /** 章节路线(ADR-097,形状同 @actiwave/dsl ChapterRoute);null=从没打开过,一章接一章往下玩 */
    route: jsonb("route"),
    /** 章节路线自己的乐观锁:每次保存 +1,与画布的 version 互不影响 */
    routeVersion: integer("route_version").notNull().default(0),
    version: integer("version").notNull().default(1),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.projectId, t.storylineSlug] })],
);

/**
 * 分镜场景:一行一条;doc = Shot(beats 时间轴,事实源)。
 * 存内容的列在库里叫 content(分镜改版首批上线的内容迁移把原来的 doc 列改名):上线前的旧代码每条读写分镜的语句都带着 doc,
 * 被放到转过的库上时只会被数据库拒绝,不会把读不过的分镜显示成空拍再存回去。只靠 SQL 迁移建的空库由 0044 改名。
 */
export const cShots = pgTable(
  "c_shots",
  {
    id: id(),
    revision: integer("revision").notNull().default(1),
    projectId: uuid("project_id")
      .notNull()
      .references(() => cProjects.id, { onDelete: "cascade" }),
    slug: text("slug").notNull(),
    title: text("title"),
    doc: jsonb("content").notNull(),
    /**
     * 画布板(第 2A 期,@actiwave/dsl 的 ShotBoard):首帧、尾帧、参考图的连线,图片节点,拍级生成设置。
     * 和剧本(content)同一个版本号、一起保存;不进发布包。带默认值,旧服务写入时不用管它。
     */
    board: jsonb("board").notNull().default(sql`'{"nodes":[],"beats":[]}'::jsonb`),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex("c_shots_project_slug").on(t.projectId, t.slug)],
);

/**
 * 分镜保存批次(ADR-080):网页的自动保存每一批带一个批次号,回包丢了重发时认出是同一批,直接返回上一次的结果。
 * 只留最近一天的;写入时顺手清掉同一分镜更早的。outcomes = 当时每个操作的结局。
 */
export const cShotOpBatches = pgTable(
  "c_shot_op_batches",
  {
    projectId: uuid("project_id")
      .notNull()
      .references(() => cProjects.id, { onDelete: "cascade" }),
    batchId: uuid("batch_id").notNull(),
    shotSlug: text("shot_slug").notNull(),
    userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    outcomes: jsonb("outcomes").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    primaryKey({ columns: [t.projectId, t.batchId] }),
    index("c_shot_op_batches_shot_time").on(t.projectId, t.shotSlug, t.createdAt),
  ],
);

/**
 * 分镜恢复点(ADR-080):每段编辑开始前留一份整镜内容,保留 30 天。
 * 按分镜的 slug 认,不挂在分镜行上:导入剧本整批替换分镜时,导入前留的恢复点不跟着旧分镜删掉。
 * reason:idle = 距离上一次改动超过 30 分钟后的第一次改动;assistant = AI 小秘书应用或撤销之前;
 * import = 导入剧本之前;restore = 恢复到某个恢复点之前。
 * 以后每次改分镜内容的形状,还在保留期内的恢复点和分镜用同一个转换函数一起转(内容迁移「要转的存放处」)。
 */
export const cShotRestorePoints = pgTable(
  "c_shot_restore_points",
  {
    id: id(),
    projectId: uuid("project_id")
      .notNull()
      .references(() => cProjects.id, { onDelete: "cascade" }),
    shotSlug: text("shot_slug").notNull(),
    /** 留下时分镜的版本号 */
    revision: integer("revision").notNull(),
    content: jsonb("content").notNull(),
    /** 留下时的画布板(第 2A 期起;之前留的按空画布板算) */
    board: jsonb("board").notNull().default(sql`'{"nodes":[],"beats":[]}'::jsonb`),
    reason: text("reason").notNull(),
    createdBy: uuid("created_by").references(() => users.id, { onDelete: "set null" }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("c_shot_restore_points_shot_time").on(t.projectId, t.shotSlug, t.createdAt)],
);

/** 资产库目录(ADR-025):项目内树,顶层=项目根(parentId null);kind=system 的 AI 子树由
 *  采纳流程自动物化(AI → 实体目录),用户不可改删;兄弟目录同名由表达式唯一索引拦。 */
export const cAssetFolders = pgTable(
  "c_asset_folders",
  {
    id: id(),
    projectId: uuid("project_id")
      .notNull()
      .references(() => cProjects.id, { onDelete: "cascade" }),
    parentId: uuid("parent_id").references((): AnyPgColumn => cAssetFolders.id, {
      onDelete: "cascade",
    }),
    name: text("name").notNull(),
    kind: assetFolderKindEnum("kind").notNull().default("user"),
    /** system 实体目录的归属 slug(显示名读时 join 实体表解析;实体删除后目录保留) */
    entitySlug: text("entity_slug"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    // parentId 为 null 的顶层目录用固定 uuid 占位参与唯一约束(Postgres 唯一索引视 NULL 互不相等)
    uniqueIndex("c_asset_folders_sibling").on(
      t.projectId,
      sql`coalesce(${t.parentId}, '00000000-0000-0000-0000-000000000000'::uuid)`,
      t.name,
    ),
    index("c_asset_folders_parent").on(t.parentId),
  ],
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
    storageKey: text("storage_key"), // 兼容投影;物理身份由 c_asset_files→c_blobs 固定
    adopted: boolean("adopted").notNull().default(false),
    status: assetStatusEnum("status").notNull().default("pending"),
    provenance: jsonb("provenance"),
    meta: jsonb("meta"),
    // ---- 资产库(ADR-025)----
    folderId: uuid("folder_id").references(() => cAssetFolders.id, { onDelete: "set null" }),
    /** 库内显示名(上传=原始文件名去扩展名;AI 图组行=实体名,文件级标签由槽位派生) */
    displayName: text("display_name"),
    size: integer("size"),
    mime: text("mime"),
    /** 来源:ai 子树只读保护;默认 ai(存量与生成流),上传流显式写 upload */
    source: assetSourceEnum("source").notNull().default("ai"),
    /** 存储后端 locator(多云预留;URL 解析按资产行记录的后端走) */
    backend: text("backend").notNull().default("local"),
    createdBy: uuid("created_by").references(() => users.id),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("c_assets_project_status").on(t.projectId, t.status),
    index("c_assets_folder").on(t.folderId),
  ],
);

/**
 * 源快照的格式版本:第 2 版起每拍、每句台词都有固定 id,分镜按严格结构存,每镜带画布板已连线的部分(ADR-079、ADR-080;
 * 首批上线的内容迁移把旧快照一次转完,读取只认当前版)
 */
export const PUBLICATION_SOURCE_FORMAT = 2 as const;
export interface PublicationSource {
  formatVersion: typeof PUBLICATION_SOURCE_FORMAT;
  /** titleImageAssetId:标题图(ADR-073 起写入);titleVideoAssetId、titleMusicAssetId:标题画面的视频与配乐(ADR-102 起写入);theme:作品主题(ADR-061 补充六起写入;更早的快照没有,改编出的作品没有主题);codexLabels:图鉴名称(ADR-063 C3 起写入);chapters:章节(ADR-064 起写入);languages:语言设置(ADR-074 起写入) */
  project: { title: string; synopsis: string | null; premise: string; stylePrompt: string; variables: unknown; selection: unknown; coverAssetId: string | null; titleImageAssetId?: string | null; titleVideoAssetId?: string | null; titleMusicAssetId?: string | null; theme?: unknown; codexLabels?: unknown; chapters?: unknown; languages?: unknown };
  /** 译文(ADR-074 起写入;没有译文的作品不写) */
  localizations?: PublicationLocalization[];
  codex: Array<{ slug: string; type: 'character' | 'scene' | 'item' | 'custom'; name: string; doc: unknown; revision: number }>;
  /** board:画布板已连线的部分(第 2 版起;引用的图在 assets/files 里,只供改编复制,不进发布包) */
  shots: Array<{ slug: string; title: string | null; doc: unknown; board: unknown; revision: number }>;
  /** backdrop:画卷背景(ADR-063 C9 起写入) */
  storylines: Array<{ slug: string; title: string; doc: unknown; version: number; backdrop?: StorylineBackdropRef; /** 章节路线(ADR-097);从没打开过的线没有 */ route?: unknown }>;
  assets: Array<{ id: string; kind: 'image' | 'video' | 'audio' | 'other'; source: 'ai' | 'upload'; displayName: string | null; backend: string; provenance: unknown }>;
  files: Array<{ assetId: string; slot: string; blobId: string }>;
}
export interface PublicationLocalization { lang: string; key: string; kind: 'text' | 'media' | 'voice'; value: string; source: string | null; voice?: unknown; speech?: boolean; origin: 'human' | 'ai'; reviewed: boolean }
export interface FileManifestEntry { blobId: string; backend: string; storageKey: string; url: string; sha256: string; size: number; mime: string }
/** 物理文件不可变,资产/版本/导出只持有引用。missing 不能伪造校验值。 */
export const cBlobs = pgTable('c_blobs', {
  id: id(), backend: text('backend').notNull(), storageKey: text('storage_key').notNull(),
  sha256: text('sha256'), size: bigint('size', { mode: 'number' }), mime: text('mime').notNull(),
  state: blobStateEnum('state').notNull().default('ready'), unreferencedAt: timestamp('unreferenced_at', { withTimezone: true }),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
}, t => [uniqueIndex('c_blobs_locator').on(t.backend, t.storageKey), check('c_blobs_ready_integrity', sql`${t.state} <> 'ready' OR (${t.sha256} ~ '^[a-f0-9]{64}$' AND ${t.size} >= 0 AND ${t.sha256} IS NOT NULL AND ${t.size} IS NOT NULL)`)]);
export const cAssetFiles = pgTable('c_asset_files', {
  assetId: uuid('asset_id').notNull().references(() => cAssets.id, { onDelete: 'cascade' }),
  slot: text('slot').notNull().default(''), blobId: uuid('blob_id').notNull().references(() => cBlobs.id, { onDelete: 'restrict' }),
}, t => [primaryKey({ columns: [t.assetId, t.slot] }), index('c_asset_files_blob').on(t.blobId)]);
export const cVersionFiles = pgTable('c_version_files', {
  versionId: uuid('version_id').notNull().references(() => cProjectVersions.id, { onDelete: 'cascade' }),
  url: text('url').notNull(), blobId: uuid('blob_id').notNull().references(() => cBlobs.id, { onDelete: 'restrict' }),
}, t => [primaryKey({ columns: [t.versionId, t.url] }), index('c_version_files_blob').on(t.blobId)]);
export const cFileControl = pgTable('c_file_control', {
  id: text('id').primaryKey().default('global'), gcEnabled: boolean('gc_enabled').notNull().default(false),
  backfillCompletedAt: timestamp('backfill_completed_at', { withTimezone: true }),
  restoreVerifiedAt: timestamp('restore_verified_at', { withTimezone: true }),
  backupLeaseUntil: timestamp('backup_lease_until', { withTimezone: true }), backupToken: uuid('backup_token'),
});

/** 编辑历史:整项目快照,append-only;保留策略(每项目 200 条/90 天)由清理任务执行 */
export const cProjectHistory = pgTable(
  "c_project_history",
  {
    id: id(),
    projectId: uuid("project_id")
      .notNull()
      .references(() => cProjects.id, { onDelete: "cascade" }),
    /** 图历史所属剧情流(ADR-028;旧数据迁移 0013 归 'main') */
    storylineSlug: text("storyline_slug").notNull().default("main"),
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
    fileManifest: jsonb("file_manifest").$type<FileManifestEntry[]>(),
    sourceSnapshot: jsonb("source_snapshot").$type<PublicationSource>(),
    requestKey: uuid("request_key"),
    changelog: text("changelog"),
    publishedBy: uuid("published_by").references(() => users.id),
    publishedAt: timestamp("published_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex("c_versions_project_version").on(t.projectId, t.version), uniqueIndex("c_versions_request").on(t.projectId, t.requestKey)],
);

/** 导出任务(构建域):server 入队,builder worker 消费;产物落对象存储。
 *  导出源=发布版本快照(append-only),导出内容不可变可追溯。 */
export const cExportJobs = pgTable(
  "c_export_jobs",
  {
    id: id(),
    projectId: uuid("project_id")
      .notNull()
      .references(() => cProjects.id, { onDelete: "cascade" }),
    /** 导出的发布版本号(c_project_versions.version) */
    version: integer("version").notNull(),
    /** 目标形态:macos-app 等(见 EXPORT_TARGET_VALUES;追加式) */
    target: exportTargetEnum("target").notNull(),
    status: exportStatusEnum("status").notNull().default("pending"),
    /** 同一次领取的写入栅栏;旧 builder 不能覆盖新租约结果。 */
    leaseToken: uuid("lease_token"),
    leaseExpiresAt: timestamp("lease_expires_at", { withTimezone: true }),
    attempt: integer("attempt").notNull().default(0),
    queueJobId: uuid("queue_job_id"),
    blobId: uuid("blob_id").references(() => cBlobs.id, { onDelete: "restrict" }),
    /** 产物 storage key(done 后才有;zip 包或 APK) */
    storageKey: text("storage_key"),
    error: text("error"),
    /** 内容包资产文件数/总字节数(done 后统计,展示用) */
    fileCount: integer("file_count"),
    totalBytes: integer("total_bytes"),
    createdBy: uuid("created_by").references(() => users.id),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("c_export_jobs_project_status").on(t.projectId, t.status),
    // 每个作品每个目标同时只有一个进行中任务(各目标可并行)
    uniqueIndex("c_export_jobs_one_active").on(t.projectId, t.target).where(sql`${t.status} in ('pending', 'running')`),
  ],
);

// ---------- LLM 管理面(ADR-019;admin /admin/llm 管"资源与路由",prompt/skill 在代码 registry) ----------
/** LLM 渠道:密钥只写不读(应用层 AES-256-GCM 加密落库,页面永远显示掩码) */
/**
 * 渠道(ADR-082):从哪儿买。一行 = 供应商、协议、接口地址、密钥、结算币种。
 * 协议决定用哪个适配器(minimax / anthropic / aicloud / mock,开放集合);一个渠道可以同时供文本、图片、视频。
 * 密钥 AES-256-GCM 加密、只写不读;改地址、换密钥就地生效,在途的视频任务用新密钥续查。
 * 健康:连续失败(连不上、429、5xx)到一定次数就冷却到 cooldown_until,期间渠道上的模型提示暂时不可用。
 */
export const cAiChannels = pgTable(
  "c_ai_channels",
  {
    id: id(),
    name: text("name").notNull(),
    /** 供应商(显示用,如「京东云」「MiniMax」) */
    vendor: text("vendor").notNull().default(""),
    protocol: text("protocol").notNull(),
    baseUrl: text("base_url").notNull(),
    apiKeyEnc: text("api_key_enc").notNull(),
    keyUpdatedAt: timestamp("key_updated_at", { withTimezone: true }).notNull().defaultNow(),
    /** 结算币种:成本价目按它记;产生成本记录后不能改 */
    currency: text("currency").$type<"CNY" | "USD">().notNull().default("CNY"),
    enabled: boolean("enabled").notNull().default(true),
    /** 连续失败次数(成功一次清零) */
    failStreak: integer("fail_streak").notNull().default(0),
    cooldownUntil: timestamp("cooldown_until", { withTimezone: true }),
    lastError: text("last_error"),
    lastErrorAt: timestamp("last_error_at", { withTimezone: true }),
    /** 账单接口(ADR-084):最近一次读取成功的时间、最近一次读取的错误(有账单接口的协议才有) */
    billReadAt: timestamp("bill_read_at", { withTimezone: true }),
    billError: text("bill_error"),
    /** 渠道的协议专属设置(ADR-092 起;「创作者本机」渠道:超时、每台电脑同时跑几个、离线等多久) */
    options: jsonb("options").$type<AiChannelOptions>().notNull().default(sql`'{}'::jsonb`),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("c_ai_channels_name").on(t.name),
    check("c_ai_channels_currency", sql`${t.currency} in ('CNY', 'USD')`),
  ],
);

/** 渠道的协议专属设置;目前只有「创作者本机」(creator-local)用,其他协议是空对象 */
export interface AiChannelOptions {
  /** 一次文字任务最长等多少秒(含排队) */
  textTimeoutSec?: number;
  /** 一次出图任务最长等多少秒(含排队) */
  imageTimeoutSec?: number;
  /** 每台电脑同时跑几个文字任务 */
  textLanes?: number;
  /** 每台电脑同时跑几张图 */
  imageLanes?: number;
  /** 电脑不在线时任务在队列里等多少秒,过了就算失败 */
  offlineWaitSec?: number;
}

/** 模型的开放范围:创作者可选 / 只给技能内部用 / 下线 */
export const AI_MODEL_SCOPES = ["creator", "internal", "offline"] as const;
export type AiModelScope = (typeof AI_MODEL_SCOPES)[number];

/**
 * 模型(ADR-082):平台卖的一个模型,绑定一个渠道。主键是标识(key,如 minimax-h3-jdo),
 * 作品、拍、节点里存的就是它;创建后不能改。同一个上游模型走两个渠道就登记成两个模型。
 * 能力(时长、分辨率、参考图张数)仍由代码里的能力表按渠道协议和上游模型名声明,不进库。
 * 成本价目按渠道币种记(price.ts,单价是微元),cost_version = 价目内容的 sha256。
 */
export const cAiModels = pgTable(
  "c_ai_models",
  {
    key: text("key").primaryKey(),
    name: text("name").notNull(),
    modality: llmModalityEnum("modality").notNull(),
    channelId: uuid("channel_id")
      .notNull()
      .references(() => cAiChannels.id, { onDelete: "restrict" }),
    /** 上游模型名(调渠道时传的 model) */
    upstream: text("upstream").notNull(),
    cost: jsonb("cost").$type<PriceTable>().notNull(),
    costVersion: text("cost_version").notNull(),
    scope: text("scope").$type<AiModelScope>().notNull().default("internal"),
    /** 一句特点(创作者选模型时看到) */
    note: text("note"),
    sort: integer("sort").notNull().default(0),
    /**
     * 售价(ADR-085):coefficient 按成本乘系数(系数为空 = 平台默认系数),再按美元汇率折成点数,成本或汇率变了自动出新版;
     * manual 手填点数,成本怎么变都不动。sale 是当前售价价目(单价是千分之一点),sale_version = 内容的 sha256,
     * 每一版都追加进 c_ai_prices。
     */
    priceMode: text("price_mode").$type<AiPriceMode>().notNull().default("coefficient"),
    priceCoefficientPermille: integer("price_coefficient_permille"),
    sale: jsonb("sale").$type<PriceTable>().notNull().default(sql`'[]'::jsonb`),
    saleVersion: text("sale_version").notNull().default(""),
    /** 模型折扣(千分比,1000 = 不打折):限时活动用,和额度池、套餐的折扣相乘 */
    discountPermille: integer("discount_permille").notNull().default(1000),
    /** 模型折扣到期时间(空 = 一直有效);过了就按不打折算 */
    discountUntil: timestamp("discount_until", { withTimezone: true }),
    /** 文本模型的上下文长度(输入加输出,token);空 = 用平台认得的值(ADR-093) */
    contextWindow: integer("context_window"),
    /** 文本模型的压缩阈值(token):小秘书的对话涨到这么长就压缩;空 = 按上下文长度自动算(ADR-093) */
    compactThreshold: integer("compact_threshold"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("c_ai_models_upstream").on(t.channelId, t.upstream),
    check("c_ai_models_key", sql`${t.key} ~ '^[a-z0-9]+(-[a-z0-9]+)*$' and length(${t.key}) <= 64`),
    check("c_ai_models_scope", sql`${t.scope} in ('creator', 'internal', 'offline')`),
    check("c_ai_models_price_mode", sql`${t.priceMode} in ('coefficient', 'manual')`),
    check("c_ai_models_discount", sql`${t.discountPermille} between 0 and 1000`),
    check("c_ai_models_coefficient", sql`${t.priceCoefficientPermille} is null or ${t.priceCoefficientPermille} between 1 and 100000`),
    check("c_ai_models_context_window", sql`${t.contextWindow} is null or (${t.modality} = 'chat' and ${t.contextWindow} between 4000 and 10000000)`),
    check("c_ai_models_compact_threshold", sql`${t.compactThreshold} is null or (${t.modality} = 'chat' and ${t.compactThreshold} >= 40000)`),
  ],
);
/** 售价的定法(ADR-085) */
export type AiPriceMode = "coefficient" | "manual";

/**
 * 受理时冻结在调用上的上下文(ADR-082),不含密钥;已有任务通过 channelId 读取轮换后的密钥。
 * 成本价目和版本一起冻结,结算按它算。
 */
export interface GenerationContext {
  /** 渠道协议(选适配器) */
  protocol: string;
  baseUrl: string;
  /** 上游模型名 */
  upstream: string;
  modelKey: string;
  channelId: string;
  currency: "CNY" | "USD";
  cost: PriceTable;
  costVersion: string;
  /** 售价价目(千分之一点)和版本、模型折扣(千分比),受理时和成本一起冻结(ADR-085);第四期之前受理的调用没有 */
  sale?: PriceTable;
  saleVersion?: string;
  discountPermille?: number;
  /** 受理时平台的美元汇率(千分比),美元渠道的成本折人民币用 */
  usdRatePermille?: number;
}
export interface GenerationResult {
  sha256?: string;
  size?: number;
  url: string;
  storageKey?: string;
  ext?: string;
  /** 语音时长(毫秒,ADR-058):播放器按它推进自动播放 */
  durationMs?: number;
}
/** 一行=一次实际可能计费的调用。视频续查和产物转存沿用 id,图组按槽位分行。 */
export const cGenerationExecutions = pgTable("c_generation_executions", {
  id: id(),
  assetId: uuid("asset_id").references(() => cAssets.id, { onDelete: "set null" }),
  projectId: text("project_id").notNull(),
  slot: text("slot").notNull().default(""),
  attempt: integer("attempt").notNull().default(1),
  status: generationExecutionStatusEnum("status").notNull().default("queued"),
  input: jsonb("input").$type<Record<string, unknown>>().notNull(),
  channelId: uuid("channel_id").references(() => cAiChannels.id, { onDelete: "restrict" }),
  modelKey: text("model_key").references(() => cAiModels.key, { onDelete: "restrict" }),
  context: jsonb("context").$type<GenerationContext>(),
  vendorTaskId: text("vendor_task_id"),
  submittedAt: timestamp("submitted_at", { withTimezone: true }),
  /** worker 首次领取的时间(整改计划阶段 4:任务列表按「领取 → 完成」估生成耗时,不含排队) */
  startedAt: timestamp("started_at", { withTimezone: true }),
  pollStartedAt: timestamp("poll_started_at", { withTimezone: true }),
  result: jsonb("result").$type<GenerationResult>(),
  leaseToken: uuid("lease_token"),
  leaseExpiresAt: timestamp("lease_expires_at", { withTimezone: true }),
  heartbeatAt: timestamp("heartbeat_at", { withTimezone: true }),
  nextDispatchAt: timestamp("next_dispatch_at", { withTimezone: true }).notNull().defaultNow(),
  /** 最近一次派发的 pg-boss job id(P-114):同一资产的在途执行共用。恢复扫描凭它判断任务是否还在队列里,在就不补投 */
  queueJobId: uuid("queue_job_id"),
  error: text("error"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
}, t => [
  uniqueIndex("c_generation_executions_asset_slot_attempt").on(t.assetId, t.slot, t.attempt),
  index("c_generation_executions_recovery").on(t.status, t.nextDispatchAt, t.leaseExpiresAt),
]);

/**
 * 技能的后台配置(ADR-083):取代 c_llm_routes 和 c_llm_skills。一行 = 代码技能清单(@actiwave/db/skills)里的一个技能:
 * 默认模型、创作者能否自选、参数和提示词覆盖;模型顺序在 c_ai_skill_models。
 * 提示词各列为 NULL = 用代码默认(server 的 skills.ts 是默认值单源);技能有哪些、模板能用哪些变量是代码的事。
 * 默认模型必须在这个技能的模型顺序里;调用时默认排第一,其余按顺序,用不了就换下一个。
 */
export const cAiSkillSettings = pgTable("c_ai_skill_settings", {
  skill: text("skill").primaryKey(),
  defaultModel: text("default_model").references(() => cAiModels.key, { onDelete: "restrict" }),
  /** 创作者能不能自己选模型(只对有选择器的技能有意义);关掉后统一用默认模型 */
  creatorChoice: boolean("creator_choice").notNull().default(true),
  /** 允许创作者用自己电脑上的模型(「创作者本机」渠道,ADR-092);不在模型顺序里,单独一个开关,默认开(真正的开关是套餐功能权限) */
  allowCreatorLocal: boolean("allow_creator_local").notNull().default(true),
  maxTokens: integer("max_tokens"),
  temperature: integer("temperature"), // ×100 存整数(0.7 → 70)
  systemBackground: text("system_background"), // 背景设定:你是谁/现在做什么
  systemOutput: text("system_output"), // 产物描述(text 格式整段;json 格式走 jsonFieldDescs 字段级)
  systemForbidden: text("system_forbidden"), // 禁止事项(拼装时置于尾部突出)
  jsonFieldDescs: jsonb("json_field_descs").$type<Record<string, string>>(), // json 产物字段级描述(字段名代码写死)
  examplePos: text("example_pos"), // 正例(空串 = 显式清掉代码默认)
  exampleNeg: text("example_neg"), // 反例
  userTemplate: text("user_template"), // {{var}} 占位由代码渲染
  format: text("format"), // "text" | "json"
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

/** 技能的模型顺序(ADR-083):position 从 0 起;删模型前要先从所有技能里拿掉 */
export const cAiSkillModels = pgTable(
  "c_ai_skill_models",
  {
    skill: text("skill").notNull().references(() => cAiSkillSettings.skill, { onDelete: "cascade" }),
    modelKey: text("model_key").notNull().references(() => cAiModels.key, { onDelete: "restrict" }),
    position: integer("position").notNull(),
  },
  (t) => [primaryKey({ columns: [t.skill, t.modelKey] }), index("c_ai_skill_models_model").on(t.modelKey)],
);

/**
 * 平台开关(ADR-085,取代 c_budget_control),单行 id = global;所有金额决策先锁它。
 * 保险丝按发起方:手动发起(含批量)和小秘书发起每天的成本上限(人民币毫元,按受理时间的 UTC 日,含在途预占)、
 * 在途上限(还没定的调用的预估成本合计,不分日期)、影子 / 强制。和创作者的余额无关。
 * 售价设置:平台默认售价系数(千分比)、美元汇率(1 美元折多少人民币,千分比);新用户默认套餐(开通创作者时加入)。
 */
export const cAiControl = pgTable('c_ai_control', {
  id: text('id').primaryKey().default('global'),
  mode: budgetModeEnum('mode').notNull().default('shadow'),
  manualDailyLimitMilli: bigint('manual_daily_limit_milli', { mode: 'number' }).notNull().default(50_000),
  assistantDailyLimitMilli: bigint('assistant_daily_limit_milli', { mode: 'number' }).notNull().default(200_000),
  inflightLimitMilli: bigint('inflight_limit_milli', { mode: 'number' }).notNull().default(50_000),
  /** 达到上限的 80% 时在「总览」的提醒里显示 */
  alertNearLimit: boolean('alert_near_limit').notNull().default(true),
  saleCoefficientPermille: integer('sale_coefficient_permille').notNull().default(1000),
  usdRatePermille: integer('usd_rate_permille').notNull().default(7000),
  newUserPlanId: uuid('new_user_plan_id').references((): AnyPgColumn => cAiPlans.id, { onDelete: 'restrict' }),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
}, t => [
  check('c_ai_control_singleton', sql`${t.id} = 'global'`),
  check('c_ai_control_coefficient', sql`${t.saleCoefficientPermille} between 1 and 100000`),
  check('c_ai_control_usd_rate', sql`${t.usdRatePermille} between 1000 and 100000`),
]);
/**
 * 账本(ADR-084):一次可能计费的调用一行,取代 c_budget_reservations(预占)和 c_llm_usage(流水)。
 * 受理时写入(预占 = 预估成本),结算、释放、待核对、未交付都改这一行;统计全从它出。
 * call_id 指向调用记录(c_generation_executions,执行协议照旧);为空的是迁移来的旧流水(当时没有调用记录)。
 * 付款人 = 发起人(平台自己发起的为空);来源:手动、批量(origin_ref = 批次键)、小秘书(某一轮)、平台。
 * 金额都是人民币毫元:estimated_milli 预估成本(预占按它),cost_milli 实际成本;cost_micro 是渠道币种的微元原值。
 * 未交付(undelivered):渠道收了费、平台没取回产物,成本照记,不算进创作者的用量。
 */
export const cAiLedger = pgTable('c_ai_ledger', {
  id: id(),
  callId: uuid('call_id').references(() => cGenerationExecutions.id, { onDelete: 'restrict' }).unique(),
  payerId: uuid('payer_id').references(() => users.id, { onDelete: 'set null' }),
  initiatorId: uuid('initiator_id').references(() => users.id, { onDelete: 'set null' }),
  projectId: uuid('project_id').references(() => cProjects.id, { onDelete: 'set null' }),
  skill: text('skill').notNull(),
  kind: llmModalityEnum('kind').notNull(),
  modelKey: text('model_key').references(() => cAiModels.key, { onDelete: 'restrict' }),
  channelId: uuid('channel_id').references(() => cAiChannels.id, { onDelete: 'restrict' }),
  /** 上游模型名快照(旧流水没有模型标识时靠它) */
  upstream: text('upstream').notNull().default(''),
  origin: aiCallOriginEnum('origin').notNull().default('manual'),
  originRef: text('origin_ref'),
  status: aiLedgerStatusEnum('status').notNull().default('held'),
  /** 实际用量(结算或渠道出结果时写):token、秒数与分辨率、张数、字符数 */
  usage: jsonb('usage').$type<LedgerUsage>(),
  estimatedMilli: bigint('estimated_milli', { mode: 'number' }),
  costMilli: bigint('cost_milli', { mode: 'number' }),
  costMicro: bigint('cost_micro', { mode: 'number' }),
  currency: text('currency').$type<'CNY' | 'USD'>(),
  costVersion: text('cost_version'),
  mode: budgetModeEnum('mode').notNull(),
  wouldReject: boolean('would_reject').notNull().default(false),
  reason: text('reason'),
  /**
   * 点数(ADR-085,千分之一点):pool_id 是受理时预占的额度池(结算永远落在它上面,平台发起的和旧账为空);
   * list_mpt 标价点数(按售价、实际用量,结算前是预估);held_mpt 预占的点数(折后);charged_mpt 实扣点数(结算后,折后);
   * 三个折扣(千分比)和售价版本受理时冻结。
   */
  poolId: uuid('pool_id').references((): AnyPgColumn => cAiPools.id, { onDelete: 'restrict' }),
  poolTypeId: uuid('pool_type_id').references((): AnyPgColumn => cAiPoolTypes.id, { onDelete: 'restrict' }),
  listMpt: bigint('list_mpt', { mode: 'number' }),
  heldMpt: bigint('held_mpt', { mode: 'number' }),
  chargedMpt: bigint('charged_mpt', { mode: 'number' }),
  modelDiscountPermille: integer('model_discount_permille').notNull().default(1000),
  poolDiscountPermille: integer('pool_discount_permille').notNull().default(1000),
  planDiscountPermille: integer('plan_discount_permille').notNull().default(1000),
  saleVersion: text('sale_version'),
  acceptedAt: timestamp('accepted_at', { withTimezone: true }).notNull().defaultNow(),
  settledAt: timestamp('settled_at', { withTimezone: true }),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
}, t => [
  index('c_ai_ledger_payer_time').on(t.payerId, t.acceptedAt),
  index('c_ai_ledger_pool').on(t.poolId),
  index('c_ai_ledger_project_time').on(t.projectId, t.acceptedAt),
  index('c_ai_ledger_status_time').on(t.status, t.acceptedAt),
  index('c_ai_ledger_time').on(t.acceptedAt),
  index('c_ai_ledger_updated').on(t.updatedAt),
]);
/** 账本里记的实际用量:计价用量(price.ts)加上规格,给明细和对账看 */
export type LedgerUsage = PriceUsage & {
  resolution?: string;
  durationSec?: number;
  /** 在创作者自己电脑上跑的(ADR-092):哪台电脑(系统、连接器和 Codex 版本)、实际用的 Codex 模型和思考强度、用时 */
  local?: { device: string; model: string; effort: string | null; ms?: number; os?: string; link?: string; codex?: string };
};

/** 人工核对(ADR-084,取代 c_budget_adjustments):只追加;幂等键防止网络重试重复核对。outcome = 核对后的账本状态 */
export const cAiAdjustments = pgTable('c_ai_adjustments', {
  id: id(),
  callId: uuid('call_id').notNull().references(() => cAiLedger.callId, { onDelete: 'restrict' }),
  actorId: uuid('actor_id').references(() => users.id, { onDelete: 'set null' }),
  idempotencyKey: uuid('idempotency_key').notNull().unique(),
  outcome: aiLedgerStatusEnum('outcome').notNull(),
  reason: text('reason').notNull(),
  previousStatus: aiLedgerStatusEnum('previous_status').notNull(),
  previousMilli: bigint('previous_milli', { mode: 'number' }),
  costMilli: bigint('cost_milli', { mode: 'number' }).notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
});

/**
 * 按天汇总(ADR-084,取代 c_budget_windows 这类投影):日期(UTC,按受理时间)× 付款人 × 作品 × 技能 × 模型 × 渠道 × 来源。
 * 报表读它,明细读账本;agent 定时把有变动的日子整天重算(refreshUsageDaily),行可以随时从账本重建。
 * 维度列不设外键(用户、作品删了也留着汇总);空值参与唯一约束(NULLS NOT DISTINCT)。
 */
export const cAiUsageDaily = pgTable('c_ai_usage_daily', {
  id: id(),
  day: date('day', { mode: 'string' }).notNull(),
  payerId: uuid('payer_id'),
  projectId: uuid('project_id'),
  skill: text('skill').notNull(),
  kind: llmModalityEnum('kind').notNull(),
  modelKey: text('model_key'),
  channelId: uuid('channel_id'),
  origin: aiCallOriginEnum('origin').notNull(),
  /** 额度池类型(ADR-085;平台发起的和旧账为空) */
  poolTypeId: uuid('pool_type_id'),
  calls: integer('calls').notNull().default(0),
  settled: integer('settled').notNull().default(0),
  released: integer('released').notNull().default(0),
  undelivered: integer('undelivered').notNull().default(0),
  pending: integer('pending').notNull().default(0),
  /** 平台成本:已结算 + 未交付的实际成本 */
  costMilli: bigint('cost_milli', { mode: 'number' }).notNull().default(0),
  /** 创作者用掉的:已结算的实际成本(未交付不算) */
  chargedMilli: bigint('charged_milli', { mode: 'number' }).notNull().default(0),
  undeliveredMilli: bigint('undelivered_milli', { mode: 'number' }).notNull().default(0),
  /** 还没定的:预占中、待核对的预估成本 */
  heldMilli: bigint('held_milli', { mode: 'number' }).notNull().default(0),
  /** 点数(千分之一点):已结算的实扣、还没定的预占 */
  chargedMpt: bigint('charged_mpt', { mode: 'number' }).notNull().default(0),
  heldMpt: bigint('held_mpt', { mode: 'number' }).notNull().default(0),
  refreshedAt: timestamp('refreshed_at', { withTimezone: true }).notNull().defaultNow(),
}, t => [
  unique('c_ai_usage_daily_identity').on(t.day, t.payerId, t.projectId, t.skill, t.kind, t.modelKey, t.channelId, t.origin, t.poolTypeId).nullsNotDistinct(),
  index('c_ai_usage_daily_day').on(t.day),
]);

/**
 * 渠道账单(ADR-084):有账单接口的渠道(AICloud)每天自动读一次,一行 = 一个渠道一天一个上游模型;
 * 金额是渠道币种的微元。手填的月度账单金额在 c_ai_channel_months。
 */
export const cAiChannelBills = pgTable('c_ai_channel_bills', {
  id: id(),
  channelId: uuid('channel_id').notNull().references(() => cAiChannels.id, { onDelete: 'restrict' }),
  /** 账单日(渠道自己的日界:AICloud 按北京时间) */
  day: date('day', { mode: 'string' }).notNull(),
  model: text('model').notNull(),
  requests: integer('requests').notNull().default(0),
  /** 渠道报的用量原样留存(token、条数、计量单位) */
  usage: jsonb('usage').$type<Record<string, unknown>>().notNull(),
  originalMicro: bigint('original_micro', { mode: 'number' }).notNull(),
  settledMicro: bigint('settled_micro', { mode: 'number' }).notNull(),
  fetchedAt: timestamp('fetched_at', { withTimezone: true }).notNull().defaultNow(),
}, t => [uniqueIndex('c_ai_channel_bills_identity').on(t.channelId, t.day, t.model)]);

/** 渠道月度对账(ADR-084):手填的账单金额(没有账单接口的渠道)和「已对平」标记 */
export const cAiChannelMonths = pgTable('c_ai_channel_months', {
  channelId: uuid('channel_id').notNull().references(() => cAiChannels.id, { onDelete: 'restrict' }),
  /** 月份第一天 */
  month: date('month', { mode: 'string' }).notNull(),
  /** 手填的账单金额(渠道币种微元);空 = 没填 */
  billMicro: bigint('bill_micro', { mode: 'number' }),
  balancedAt: timestamp('balanced_at', { withTimezone: true }),
  balancedBy: uuid('balanced_by').references(() => users.id, { onDelete: 'set null' }),
  note: text('note'),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
}, t => [primaryKey({ columns: [t.channelId, t.month] })]);

// ---------- 点数、额度池与套餐(ADR-085) ----------

/**
 * 售价的历史版本(ADR-085):只追加。模型每出一版售价(改系数、改手填价、成本或汇率变了)追加一行;
 * 账本记 sale_version,这里能查到那一版的价目。table 的单价是千分之一点。
 */
export const cAiPrices = pgTable('c_ai_prices', {
  id: id(),
  modelKey: text('model_key').notNull().references(() => cAiModels.key, { onDelete: 'cascade' }),
  version: text('version').notNull(),
  mode: text('mode').$type<AiPriceMode>().notNull(),
  /** 按系数时用的系数和汇率(千分比);手填为空 */
  coefficientPermille: integer('coefficient_permille'),
  usdRatePermille: integer('usd_rate_permille'),
  table: jsonb('table').$type<PriceTable>().notNull(),
  createdBy: uuid('created_by').references(() => users.id, { onDelete: 'set null' }),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
}, t => [index('c_ai_prices_model').on(t.modelKey, t.createdAt)]);

/**
 * 额度池类型(ADR-085,界面上就叫「额度池」):模板,定能用在哪些技能(必要时再限定模型);每人每期各领一份(c_ai_pools)。
 * models 为空 = 不限,跟着技能走。kind = compensation 的是系统的「常驻补偿池」:只有一行,能用于全部技能,
 * 不能改、不能归档,挑池时固定排最后(不进 c_ai_pick_orders)。归档 = 软删除,历史账目照常显示。
 */
export const cAiPoolTypes = pgTable('c_ai_pool_types', {
  id: id(),
  name: text('name').notNull(),
  kind: text('kind').$type<'normal' | 'compensation'>().notNull().default('normal'),
  skills: text('skills').array().notNull().default(sql`'{}'::text[]`),
  models: text('models').array(),
  /** 后台和创作端的显示顺序 */
  sort: integer('sort').notNull().default(0),
  archivedAt: timestamp('archived_at', { withTimezone: true }),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
}, t => [
  uniqueIndex('c_ai_pool_types_name').on(t.name),
  uniqueIndex('c_ai_pool_types_compensation').on(t.kind).where(sql`${t.kind} = 'compensation'`),
  check('c_ai_pool_types_kind', sql`${t.kind} in ('normal', 'compensation')`),
]);

/** 挑池顺序(ADR-085):每个发起方一张有顺序的可用池列表;常驻补偿池固定排最后,不入表 */
export const cAiPickOrders = pgTable('c_ai_pick_orders', {
  initiator: aiInitiatorEnum('initiator').notNull(),
  poolTypeId: uuid('pool_type_id').notNull().references(() => cAiPoolTypes.id, { onDelete: 'cascade' }),
  position: integer('position').notNull(),
}, t => [primaryKey({ columns: [t.initiator, t.poolTypeId] })]);

/** 套餐(ADR-085):包含哪些额度池(c_ai_plan_pools)、套餐折扣(千分比)。只发给创作者;归档 = 软删除 */
export const cAiPlans = pgTable('c_ai_plans', {
  id: id(),
  name: text('name').notNull(),
  /** 备注(仅后台可见) */
  note: text('note').notNull().default(''),
  discountPermille: integer('discount_permille').notNull().default(1000),
  sort: integer('sort').notNull().default(0),
  archivedAt: timestamp('archived_at', { withTimezone: true }),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
}, t => [
  uniqueIndex('c_ai_plans_name').on(t.name),
  check('c_ai_plans_discount', sql`${t.discountPermille} between 0 and 1000`),
]);

/** 套餐里的一个额度池:每人每期发多少点(界面上叫「额度计划」,千分之一点)、多久一期、额度池折扣 */
export const cAiPlanPools = pgTable('c_ai_plan_pools', {
  planId: uuid('plan_id').notNull().references(() => cAiPlans.id, { onDelete: 'cascade' }),
  poolTypeId: uuid('pool_type_id').notNull().references(() => cAiPoolTypes.id, { onDelete: 'restrict' }),
  pointsMpt: bigint('points_mpt', { mode: 'number' }).notNull(),
  period: aiPoolPeriodEnum('period').notNull().default('daily'),
  discountPermille: integer('discount_permille').notNull().default(1000),
  position: integer('position').notNull().default(0),
}, t => [
  primaryKey({ columns: [t.planId, t.poolTypeId] }),
  check('c_ai_plan_pools_points', sql`${t.pointsMpt} >= 0`),
  check('c_ai_plan_pools_discount', sql`${t.discountPermille} between 0 and 1000`),
]);

/** 套餐开了哪些功能(ADR-092):功能清单在代码里(features.ts),这里只存开着的;新套餐、新功能默认都不开 */
export const cAiPlanFeatures = pgTable('c_ai_plan_features', {
  planId: uuid('plan_id').notNull().references(() => cAiPlans.id, { onDelete: 'cascade' }),
  feature: text('feature').notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
}, t => [primaryKey({ columns: [t.planId, t.feature] })]);

/** 用户当前的套餐(ADR-085):每人最多一个;没开通创作者的用户没有 */
export const cAiUserPlans = pgTable('c_ai_user_plans', {
  userId: uuid('user_id').primaryKey().references(() => users.id, { onDelete: 'cascade' }),
  planId: uuid('plan_id').notNull().references(() => cAiPlans.id, { onDelete: 'restrict' }),
  startedAt: timestamp('started_at', { withTimezone: true }).notNull().defaultNow(),
  note: text('note'),
}, t => [index('c_ai_user_plans_plan').on(t.planId)]);

/**
 * 用户名下的一个额度池(ADR-085)= 用户 × 额度池类型 × 时间段。余额不存死数:发放点数 + c_ai_credit_moves 的合计。
 * 套餐发的按天 / 周 / 月懒生成(当期第一次用到时才建),到期作废;赠送这类独立池发放时填点数、有效期(可以不设)和折扣;
 * 常驻补偿池每人一个,不过期,发放点数为 0,全靠变动入账。revoked_at:换套餐作废、赠送收回余额,之后不能再用。
 * 能用的技能和限定模型跟着额度池类型走。
 */
export const cAiPools = pgTable('c_ai_pools', {
  id: id(),
  userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  poolTypeId: uuid('pool_type_id').notNull().references(() => cAiPoolTypes.id, { onDelete: 'restrict' }),
  source: aiPoolSourceEnum('source').notNull(),
  /** 套餐发的:哪个套餐、周期 */
  planId: uuid('plan_id').references(() => cAiPlans.id, { onDelete: 'set null' }),
  period: aiPoolPeriodEnum('period'),
  grantedMpt: bigint('granted_mpt', { mode: 'number' }).notNull().default(0),
  discountPermille: integer('discount_permille').notNull().default(1000),
  startsAt: timestamp('starts_at', { withTimezone: true }).notNull().defaultNow(),
  /** 到期时间(不含);空 = 不过期 */
  expiresAt: timestamp('expires_at', { withTimezone: true }),
  revokedAt: timestamp('revoked_at', { withTimezone: true }),
  /** 发放原因(赠送、补偿给创作者看)或支付单号 */
  reason: text('reason'),
  /** 发放这个池子的后台改动(赠送一批人时同一条) */
  changeId: uuid('change_id').references((): AnyPgColumn => cAiConfigChanges.id, { onDelete: 'set null' }),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
}, t => [
  index('c_ai_pools_user').on(t.userId, t.expiresAt),
  index('c_ai_pools_change').on(t.changeId),
  uniqueIndex('c_ai_pools_plan_period').on(t.userId, t.poolTypeId, t.startsAt).where(sql`${t.source} = 'plan' and ${t.revokedAt} is null`),
  uniqueIndex('c_ai_pools_compensation').on(t.userId).where(sql`${t.source} = 'compensation'`),
  check('c_ai_pools_granted', sql`${t.grantedMpt} >= 0`),
  check('c_ai_pools_discount', sql`${t.discountPermille} between 0 and 1000`),
]);

/**
 * 点数的一次变动(ADR-085):只追加。预占记负数,结算记实扣与预占的差,释放和退还记正数,后台调整正负都有。
 * 来自调用的带 call_id,来自后台改动的带 change_id。
 */
export const cAiCreditMoves = pgTable('c_ai_credit_moves', {
  id: id(),
  poolId: uuid('pool_id').notNull().references(() => cAiPools.id, { onDelete: 'cascade' }),
  kind: aiCreditMoveKindEnum('kind').notNull(),
  amountMpt: bigint('amount_mpt', { mode: 'number' }).notNull(),
  callId: uuid('call_id'),
  changeId: uuid('change_id').references((): AnyPgColumn => cAiConfigChanges.id, { onDelete: 'set null' }),
  note: text('note'),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
}, t => [
  index('c_ai_credit_moves_pool').on(t.poolId),
  index('c_ai_credit_moves_call').on(t.callId),
  index('c_ai_credit_moves_change').on(t.changeId),
]);

/**
 * 后台改动记录(ADR-085):只追加。套餐、额度池类型、挑池顺序、换套餐、赠送与收回、补偿、新用户配置、保险丝、售价设置。
 * target 是改的东西(plan / pool_type / pick_order / user_plan / gift / gift_revoke / compensation / new_user / fuse / price),
 * target_id 是它的 id(用户、套餐、额度池类型、模型标识);affected_users / affected_mpt 是动到余额的人数和点数合计。
 */
export const cAiConfigChanges = pgTable('c_ai_config_changes', {
  id: id(),
  actorId: uuid('actor_id').references(() => users.id, { onDelete: 'set null' }),
  target: text('target').notNull(),
  targetId: text('target_id'),
  summary: text('summary').notNull(),
  before: jsonb('before').$type<unknown>(),
  after: jsonb('after').$type<unknown>(),
  reason: text('reason').notNull().default(''),
  affectedUsers: integer('affected_users').notNull().default(0),
  affectedMpt: bigint('affected_mpt', { mode: 'number' }).notNull().default(0),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
}, t => [index('c_ai_config_changes_target').on(t.target, t.targetId, t.createdAt)]);

/** 保险丝触发记录(ADR-085):强制模式下某道保险丝当天第一次拦下调用记一行,之后只加次数和最后时间 */
export const cAiFuseTrips = pgTable('c_ai_fuse_trips', {
  day: date('day', { mode: 'string' }).notNull(),
  fuse: aiFuseEnum('fuse').notNull(),
  limitMilli: bigint('limit_milli', { mode: 'number' }).notNull(),
  count: integer('count').notNull().default(1),
  firstAt: timestamp('first_at', { withTimezone: true }).notNull().defaultNow(),
  lastAt: timestamp('last_at', { withTimezone: true }).notNull().defaultNow(),
}, t => [primaryKey({ columns: [t.day, t.fuse] })]);

export type CAiChannelRow = typeof cAiChannels.$inferSelect;
export type CAiModelRow = typeof cAiModels.$inferSelect;
export type CAiSkillSettingsRow = typeof cAiSkillSettings.$inferSelect;
export type CAiLedgerRow = typeof cAiLedger.$inferSelect;
export type CAiControlRow = typeof cAiControl.$inferSelect;
export type CAiPoolTypeRow = typeof cAiPoolTypes.$inferSelect;
export type CAiPlanRow = typeof cAiPlans.$inferSelect;
export type CAiPlanPoolRow = typeof cAiPlanPools.$inferSelect;
export type CAiPoolRow = typeof cAiPools.$inferSelect;

export type CProjectRow = typeof cProjects.$inferSelect;
export type CCodexEntityRow = typeof cCodexEntities.$inferSelect;
export type CStoryboardMapRow = typeof cStoryboardMaps.$inferSelect;
export type CShotRow = typeof cShots.$inferSelect;
export type CAssetRow = typeof cAssets.$inferSelect;
export type CProjectHistoryRow = typeof cProjectHistory.$inferSelect;
export type CProjectVersionRow = typeof cProjectVersions.$inferSelect;
export type CExportJobRow = typeof cExportJobs.$inferSelect;

// ---------- 内容安全与客户端(ADR-049) ----------

export const reportReasonEnum = pgEnum("report_reason", [...REPORT_REASON_VALUES]);
export const reportStatusEnum = pgEnum("report_status", [...REPORT_STATUS_VALUES]);

/** 云存档:每用户每作品每槽位一份(本期只用 slot=auto);data 为引擎 SaveData */
export const cCloudSaves = pgTable(
  "c_cloud_saves",
  {
    id: id(),
    userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    projectId: uuid("project_id").notNull().references(() => cProjects.id, { onDelete: "cascade" }),
    slot: text("slot").notNull().default("auto"),
    /** 存档对应的作品发布版本 */
    version: integer("version").notNull(),
    data: jsonb("data").notNull(),
    /** 客户端最后修改时间:只接受比已存更新的写入(多设备以最后写入为准) */
    clientUpdatedAt: timestamp("client_updated_at", { withTimezone: true }).notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex("c_cloud_saves_identity").on(t.userId, t.projectId, t.slot)],
);

/** 作品举报:游客可举报(reporterId 为空,记录 IP 摘要用于限频);管理员驳回或下架 */
export const cReports = pgTable(
  "c_reports",
  {
    id: id(),
    projectId: uuid("project_id").notNull().references(() => cProjects.id, { onDelete: "cascade" }),
    reporterId: uuid("reporter_id").references(() => users.id, { onDelete: "set null" }),
    /** 举报来源 IP 的 SHA-256(不存明文 IP),用于限频 */
    reporterIpHash: text("reporter_ip_hash"),
    reason: reportReasonEnum("reason").notNull(),
    detail: text("detail"),
    status: reportStatusEnum("status").notNull().default("open"),
    handledBy: uuid("handled_by").references(() => users.id, { onDelete: "set null" }),
    handledAt: timestamp("handled_at", { withTimezone: true }),
    note: text("note"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("c_reports_status_created").on(t.status, t.createdAt), index("c_reports_project").on(t.projectId)],
);

/** 用户屏蔽创作者:客户端拉取列表后本地隐藏其作品 */
export const cUserBlocks = pgTable(
  "c_user_blocks",
  {
    userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    blockedUserId: uuid("blocked_user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.userId, t.blockedUserId] })],
);

// ---------- 游玩埋点(ADR-062) ----------

/**
 * 原始游玩事件:匿名,只含作品、发布版本、事件类型、少量参数、端与本机随机生成的游玩会话 id;
 * 不记账号、IP、设备指纹。按天聚合进 c_play_daily,超过保留期(PLAY_EVENT_RETENTION_DAYS)后删除。
 * 类型与端是文本列(取值由契约 zod 校验),新增类型不用迁移枚举。
 */
export const cPlayEvents = pgTable(
  "c_play_events",
  {
    id: bigserial("id", { mode: "number" }).primaryKey(),
    projectId: uuid("project_id").notNull().references(() => cProjects.id, { onDelete: "cascade" }),
    version: integer("version").notNull(),
    type: text("type").notNull(),
    /** 事件参数(分镜 id、选项 id、结局 id 等);没有时为空串,便于聚合主键 */
    key: text("key").notNull().default(""),
    /** 时长类参数(选择卡停留、首屏加载),毫秒 */
    ms: integer("ms"),
    platform: text("platform").notNull(),
    /** 当时显示的内容语言(ADR-074 第 5 期);作品只有原文、旧播放器与宿主自己记的事件为空串 */
    lang: text("lang").notNull().default(""),
    /** 本机随机生成的游玩会话 id(每次打开播放页一份,不跨作品复用、不落本地存储) */
    session: text("session").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("c_play_events_created").on(t.createdAt)],
);

/** 按天(UTC)聚合:事件数、去重会话数、时长合计与计数(求均值用) */
export const cPlayDaily = pgTable(
  "c_play_daily",
  {
    day: date("day", { mode: "string" }).notNull(),
    projectId: uuid("project_id").notNull().references(() => cProjects.id, { onDelete: "cascade" }),
    version: integer("version").notNull(),
    type: text("type").notNull(),
    key: text("key").notNull().default(""),
    platform: text("platform").notNull(),
    /** 内容语言(同 c_play_events.lang) */
    lang: text("lang").notNull().default(""),
    events: integer("events").notNull(),
    sessions: integer("sessions").notNull(),
    msSum: bigint("ms_sum", { mode: "number" }).notNull().default(0),
    msCount: integer("ms_count").notNull().default(0),
  },
  (t) => [primaryKey({ columns: [t.day, t.projectId, t.version, t.type, t.key, t.platform, t.lang] }), index("c_play_daily_project").on(t.projectId, t.day)],
);

export type CCloudSaveRow = typeof cCloudSaves.$inferSelect;
export type CReportRow = typeof cReports.$inferSelect;

// ---------- AI 小秘书(ADR-086):0054 建了七张 c_assistant_* 表;0055 加创作备忘、自定义人设两张表和做事侧重;0057 加对话压缩 ----------

export type AssistantRunStatus = (typeof ASSISTANT_RUN_STATUS_VALUES)[number];
export type AssistantMessageRole = (typeof ASSISTANT_MESSAGE_ROLE_VALUES)[number];

/** 一个对话:属于一个用户,第一版限定在一部作品里(project_id 可空,为日后跨作品的对话留位) */
export const cAssistantThreads = pgTable(
  "c_assistant_threads",
  {
    id: id(),
    userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    projectId: uuid("project_id").references(() => cProjects.id, { onDelete: "cascade" }),
    title: text("title").notNull().default(""),
    /** 这个对话里模型最近一次看到的创作备忘(对话第一句带上、memo_save 写过);和作品的备忘(c_assistant_memos)不同时,下一句的状态更新里告诉模型 */
    memoSeen: text("memo_seen").notNull().default(""),
    status: text("status").$type<(typeof ASSISTANT_THREAD_STATUS_VALUES)[number]>().notNull().default("active"),
    /** 线程开始时放进第一条消息的作品上下文:full 整份剧本文件 / overview 只放概况;tokens 是估算 */
    contextMode: text("context_mode"),
    contextTokens: integer("context_tokens"),
    /**
     * 这个对话用哪边的模型(接入我的 Codex 第四期,ADR-092):local 我的 Codex / platform 平台模型;
     * null = 按「小秘书默认使用我的 Codex」
     */
    modelRoute: text("model_route").$type<"local" | "platform">(),
    lastRunAt: timestamp("last_run_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("c_assistant_threads_user_project").on(t.userId, t.projectId, t.updatedAt),
    check("c_assistant_threads_status", sql`${t.status} in ('active', 'archived')`),
    check("c_assistant_threads_model_route", sql`${t.modelRoute} in ('local', 'platform')`),
  ],
);

/**
 * 对话里的一条消息,只追加。content 是 Pi 的消息 JSON(含思考块及其签名),原样保存、原样回传;
 * format_version 是这份 JSON 的格式版本(Pi 升级改了形状时据此转换)。
 * text 是给人看的正文:用户消息是用户打的字(不含作品上下文、界面线索),助手消息是回答的文字。
 */
export const cAssistantMessages = pgTable(
  "c_assistant_messages",
  {
    id: id(),
    threadId: uuid("thread_id").notNull().references(() => cAssistantThreads.id, { onDelete: "cascade" }),
    seq: integer("seq").notNull(),
    role: text("role").$type<AssistantMessageRole>().notNull(),
    content: jsonb("content").notNull(),
    formatVersion: integer("format_version").notNull().default(1),
    runId: uuid("run_id").references((): AnyPgColumn => cAssistantRuns.id, { onDelete: "set null" }),
    text: text("text"),
    usage: jsonb("usage"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("c_assistant_messages_seq").on(t.threadId, t.seq),
    index("c_assistant_messages_run").on(t.runId),
    check("c_assistant_messages_role", sql`${t.role} in ('user', 'assistant', 'toolResult')`),
  ],
);

/**
 * 一次对话压缩(ADR-093),只追加,一个对话以最近的一条为准。消息表不动:发给模型的历史 = 消息 + 最近一次压缩
 * (算法在 @actiwave/assistant 的 compact.ts)。seq 是压缩时最后一条消息的序号;序号不大于 trim_seq 的读取结果换成一行、思考去掉;
 * 序号不大于 summary_seq 的消息由 head(摘要、那时的作品上下文和备忘)代替,没做摘要时两列都为空。
 */
export const cAssistantCompactions = pgTable(
  "c_assistant_compactions",
  {
    id: id(),
    threadId: uuid("thread_id").notNull().references(() => cAssistantThreads.id, { onDelete: "cascade" }),
    runId: uuid("run_id").references((): AnyPgColumn => cAssistantRuns.id, { onDelete: "set null" }),
    seq: integer("seq").notNull(),
    trimSeq: integer("trim_seq").notNull(),
    summarySeq: integer("summary_seq"),
    head: text("head"),
    /** 压缩前后整个请求大约多少 token */
    tokensBefore: integer("tokens_before").notNull(),
    tokensAfter: integer("tokens_after").notNull(),
    /** 写摘要的模型(c_ai_models.key,不加外键);没做摘要为空 */
    modelKey: text("model_key"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("c_assistant_compactions_thread").on(t.threadId, t.createdAt),
    check("c_assistant_compactions_summary", sql`(${t.summarySeq} is null) = (${t.head} is null)`),
  ],
);

/**
 * 一轮执行。limits 是本轮开始时抄下的限额快照;费用分对话(秘书池)与生成(创作池)记点数,成本(人民币毫元)合计;
 * usage 是本轮的 token 合计(输入、输出、缓存读、缓存写)。heartbeat_at 心跳,超时判为 interrupted;
 * cancel_requested:停止按钮经数据库传给执行器(对话接口和循环之间只经数据库和执行器接口往来)。
 */
export const cAssistantRuns = pgTable(
  "c_assistant_runs",
  {
    id: id(),
    threadId: uuid("thread_id").notNull().references(() => cAssistantThreads.id, { onDelete: "cascade" }),
    userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    projectId: uuid("project_id").references(() => cProjects.id, { onDelete: "cascade" }),
    status: text("status").$type<AssistantRunStatus>().notNull().default("queued"),
    stopReason: text("stop_reason"),
    error: text("error"),
    steps: integer("steps").notNull().default(0),
    /** 最近一次模型调用用的模型(c_ai_models.key,不加外键:模型删了记录照留) */
    modelKey: text("model_key"),
    /** 这一轮用的人设:预置人设的 id,或自定义人设的 id */
    persona: text("persona").notNull(),
    /** 自定义人设在发起时的内容(之后改了、删了人设,这一轮照旧);预置人设为空。形状见 @actiwave/assistant 的 CustomPersonaSpec */
    customPersona: jsonb("custom_persona"),
    /** 发起时选的做事侧重,按优先级排 */
    traits: text("traits").array().notNull().default(sql`'{}'::text[]`),
    promptVersion: integer("prompt_version").notNull(),
    limits: jsonb("limits").notNull(),
    costMilli: bigint("cost_milli", { mode: "number" }).notNull().default(0),
    chatMpt: bigint("chat_mpt", { mode: "number" }).notNull().default(0),
    creationMpt: bigint("creation_mpt", { mode: "number" }).notNull().default(0),
    usage: jsonb("usage").notNull().default({ input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }),
    cancelRequested: boolean("cancel_requested").notNull().default(false),
    /** 领走这一轮的执行进程(第四期起,ADR-090):worker 的实例名;空 = 还在排队、没人领。部署时让出的轮次清空它,重新排队 */
    worker: text("worker"),
    /** 动作轮(P2 起,ADR-088):执行的是用户确认过的哪张确认卡、执行到哪儿了;空 = 普通的一轮对话。形状见 @actiwave/assistant 的 ActionRecordSchema */
    action: jsonb("action"),
    heartbeatAt: timestamp("heartbeat_at", { withTimezone: true }),
    startedAt: timestamp("started_at", { withTimezone: true }),
    finishedAt: timestamp("finished_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("c_assistant_runs_thread").on(t.threadId, t.createdAt),
    index("c_assistant_runs_user").on(t.userId, t.createdAt),
    // 后台审计(ADR-090):按时间、按作品查
    index("c_assistant_runs_created").on(t.createdAt),
    index("c_assistant_runs_project").on(t.projectId, t.createdAt),
    index("c_assistant_runs_active").on(t.status).where(sql`${t.status} in ('queued', 'running')`),
    check("c_assistant_runs_status", sql`${t.status} in ('queued', 'running', 'waiting', 'completed', 'cancelled', 'failed', 'interrupted')`),
  ],
);

/**
 * 一批改动(P1 起写入):一轮对话暂存的操作序列,每个操作带旧值和新值;用户应用才落库,应用后可整轮撤销。
 * undo 是逐项的撤销状态;format_version 是操作序列的格式版本(数据结构升级时标记旧改动集用)。
 */
export const cAssistantChangesets = pgTable(
  "c_assistant_changesets",
  {
    id: id(),
    runId: uuid("run_id").notNull().references(() => cAssistantRuns.id, { onDelete: "cascade" }),
    threadId: uuid("thread_id").notNull().references(() => cAssistantThreads.id, { onDelete: "cascade" }),
    projectId: uuid("project_id").notNull().references(() => cProjects.id, { onDelete: "cascade" }),
    userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    status: text("status").$type<(typeof ASSISTANT_CHANGESET_STATUS_VALUES)[number]>().notNull().default("pending"),
    ops: jsonb("ops").notNull().default([]),
    diff: jsonb("diff"),
    undo: jsonb("undo"),
    formatVersion: integer("format_version").notNull().default(1),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    appliedAt: timestamp("applied_at", { withTimezone: true }),
    undoneAt: timestamp("undone_at", { withTimezone: true }),
  },
  (t) => [
    index("c_assistant_changesets_project").on(t.projectId, t.createdAt),
    index("c_assistant_changesets_run").on(t.runId),
    check("c_assistant_changesets_status", sql`${t.status} in ('pending', 'applied', 'discarded', 'undone')`),
  ],
);

/** 小秘书的全局设置,单行 id = global;settings 由 @actiwave/assistant 的 readSettings 逐项校验(缺的、不合法的项按默认值) */
export const cAssistantControl = pgTable(
  "c_assistant_control",
  {
    id: text("id").primaryKey().default("global"),
    settings: jsonb("settings").notNull().default({}),
    updatedBy: uuid("updated_by").references(() => users.id, { onDelete: "set null" }),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [check("c_assistant_control_singleton", sql`${t.id} = 'global'`)],
);

/**
 * 一个用户的偏好:选的人设(预置人设的 id,或自己的自定义人设的 id;那个人设删了就回到默认)、
 * 做事侧重(按优先级排,最多 3 项)、默认模式(先预览 preview / 直接应用 direct,P2 起可选)
 */
export const cAssistantPrefs = pgTable(
  "c_assistant_prefs",
  {
    userId: uuid("user_id").primaryKey().references(() => users.id, { onDelete: "cascade" }),
    persona: text("persona").notNull().default("lan"),
    traits: text("traits").array().notNull().default(sql`'{}'::text[]`),
    mode: text("mode").$type<(typeof ASSISTANT_MODE_VALUES)[number]>().notNull().default("preview"),
    /** 自己设的每轮点数上限(毫点),代替平台的费用软上限;空 = 按平台的(0055 起) */
    turnLimitMpt: integer("turn_limit_mpt"),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [check("c_assistant_prefs_mode", sql`${t.mode} in ('preview', 'direct')`)],
);

/**
 * 创作备忘(小秘书区,0055 起):一位用户在一部作品上一份,一行一条长期有效的约定。
 * memo_save 和用户在面板、小秘书区改的都是这一份;同一作品的所有对话共用(以前按对话各存一份,0055 迁过来时取每部作品最近的那个对话的)。
 */
export const cAssistantMemos = pgTable(
  "c_assistant_memos",
  {
    userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    projectId: uuid("project_id").notNull().references(() => cProjects.id, { onDelete: "cascade" }),
    memo: text("memo").notNull().default(""),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.userId, t.projectId] })],
);

/**
 * 自定义人设(小秘书区,0055 起):称呼、头像(一个字 + 颜色)、性格(预置的词 + 至多 1 个自己写的词)、人物设定和语言风格。
 * 只影响措辞;每人能建几个看后台设置(可按套餐覆盖)。sample 是最近一次「试一句」得到的示例,卡片上显示。
 */
export const cAssistantPersonas = pgTable(
  "c_assistant_personas",
  {
    id: id(),
    userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    glyph: text("glyph").notNull(),
    color: text("color").notNull(),
    tempers: text("tempers").array().notNull().default(sql`'{}'::text[]`),
    customTemper: text("custom_temper").notNull().default(""),
    background: text("background").notNull().default(""),
    style: text("style").notNull().default(""),
    sample: text("sample").notNull().default(""),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("c_assistant_personas_user").on(t.userId, t.createdAt)],
);

/**
 * 一轮的事件(第四期起,ADR-090):worker 跑循环,把发给界面的事件按序号写在这里,对话接口读它推给浏览器,
 * 断线重连凭最后收到的序号补发。连续的文字片段合成一条再写。一轮结束 10 分钟后删掉(正文都在消息表里)。
 */
export const cAssistantEvents = pgTable(
  "c_assistant_events",
  {
    runId: uuid("run_id").notNull().references(() => cAssistantRuns.id, { onDelete: "cascade" }),
    seq: integer("seq").notNull(),
    event: jsonb("event").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.runId, t.seq] })],
);

export type CAssistantThreadRow = typeof cAssistantThreads.$inferSelect;
export type CAssistantMessageRow = typeof cAssistantMessages.$inferSelect;
export type CAssistantRunRow = typeof cAssistantRuns.$inferSelect;
export type CAssistantCompactionRow = typeof cAssistantCompactions.$inferSelect;
export type CAssistantChangesetRow = typeof cAssistantChangesets.$inferSelect;
export type CAssistantPersonaRow = typeof cAssistantPersonas.$inferSelect;

// ---------- 接入我的 Codex(ADR-092):创作者把自己电脑上的 OpenAI Codex 接进来 ----------
// 注意:c_codex_entities 是作品的设定集,和这里无关;这里的表都以 c_codex_link_ 开头。

/**
 * 连接口令:创作者在「自带模型」页点连接时生成,10 分钟内有效、只能用一次;库里只存哈希。
 * 本机连接器拿它换一台电脑的长期凭证(c_codex_link_devices.token_hash)。
 */
export const cCodexLinkTokens = pgTable(
  "c_codex_link_tokens",
  {
    tokenHash: text("token_hash").primaryKey(),
    userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    usedAt: timestamp("used_at", { withTimezone: true }),
    deviceId: uuid("device_id"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("c_codex_link_tokens_user").on(t.userId, t.createdAt)],
);

/** 连接器在电脑上读到的一个 Codex 模型(model/list 的结果,只留界面要用的) */
export interface CodexLinkModel {
  id: string;
  displayName: string;
  /** 支持的思考强度,按 Codex 的取值(low / medium / high / xhigh / max …) */
  efforts: string[];
  defaultEffort: string | null;
  isDefault: boolean;
}

/**
 * 连上的电脑:每位用户同一时间只有一台(新连一台,旧的作废,revoke_reason = replaced)。
 * token_hash 是电脑长期凭证的哈希;断开、套餐关掉功能、被新电脑替换时写 revoked_at,凭证随即失效。
 */
export const cCodexLinkDevices = pgTable(
  "c_codex_link_devices",
  {
    id: id(),
    userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    /** 电脑名(连接器报的主机名,界面上显示) */
    name: text("name").notNull(),
    /** darwin / win32 / linux */
    os: text("os").notNull(),
    arch: text("arch").notNull().default(""),
    codexVersion: text("codex_version").notNull().default(""),
    linkVersion: text("link_version").notNull().default(""),
    /** ChatGPT 套餐类型(account/read 的 planType,如 plus / pro);只用来提示出图能不能用 */
    planType: text("plan_type"),
    models: jsonb("models").$type<CodexLinkModel[]>().notNull().default(sql`'[]'::jsonb`),
    /** 这台电脑的 Codex 有全局说明(~/.codex/AGENTS.md 或 AGENTS.override.md)时它的大小;它会影响生成结果,「自带模型」页提示一句。null = 没有 */
    agentsMdBytes: integer("agents_md_bytes"),
    tokenHash: text("token_hash").notNull(),
    connectedAt: timestamp("connected_at", { withTimezone: true }).notNull().defaultNow(),
    lastSeenAt: timestamp("last_seen_at", { withTimezone: true }).notNull().defaultNow(),
    revokedAt: timestamp("revoked_at", { withTimezone: true }),
    /** user = 自己断开;feature_off = 套餐关掉了功能;replaced = 连了另一台 */
    revokeReason: text("revoke_reason"),
  },
  (t) => [
    uniqueIndex("c_codex_link_devices_token").on(t.tokenHash),
    uniqueIndex("c_codex_link_devices_active").on(t.userId).where(sql`${t.revokedAt} is null`),
    check("c_codex_link_devices_reason", sql`${t.revokeReason} is null or ${t.revokeReason} in ('user', 'feature_off', 'replaced')`),
  ],
);

/**
 * 创作者的「自带模型」设置:创作时、小秘书默认用不用我的 Codex(都默认开),各自的模型和思考强度
 * (空 = 用推荐值;推荐值不在这台电脑的模型列表里时用 Codex 自己的默认模型)。
 */
export const cCodexLinkPrefs = pgTable("c_codex_link_prefs", {
  userId: uuid("user_id").primaryKey().references(() => users.id, { onDelete: "cascade" }),
  createOn: boolean("create_on").notNull().default(true),
  createModel: text("create_model"),
  createEffort: text("create_effort"),
  assistantOn: boolean("assistant_on").notNull().default(true),
  assistantModel: text("assistant_model"),
  assistantEffort: text("assistant_effort"),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

export const CODEX_LINK_JOB_KINDS = ["text", "image", "step"] as const;
export const CODEX_LINK_JOB_STATUSES = ["queued", "running", "done", "failed", "cancelled", "expired"] as const;
export type CodexLinkJobKind = (typeof CODEX_LINK_JOB_KINDS)[number];
export type CodexLinkJobStatus = (typeof CODEX_LINK_JOB_STATUSES)[number];

/**
 * 交给电脑的任务:平台写一行(queued)并 NOTIFY codex_link_jobs,连接器长轮询领走(running,租约随心跳续),
 * 跑完回传结果(done / failed);超过 deadline_at 还没完成的算 expired。text = 文字,image = 出图,step = 小秘书的一步。
 * payload 是发给电脑的全部内容(系统提示、正文、输出格式、参考图地址);result 是电脑交回的(文字、用量、图片的存储键)。
 */
export const cCodexLinkJobs = pgTable(
  "c_codex_link_jobs",
  {
    id: id(),
    userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    deviceId: uuid("device_id").references(() => cCodexLinkDevices.id, { onDelete: "set null" }),
    kind: text("kind").$type<CodexLinkJobKind>().notNull(),
    status: text("status").$type<CodexLinkJobStatus>().notNull().default("queued"),
    /** 发起的技能(和账本的 skill 同一套取值) */
    skill: text("skill").notNull(),
    projectId: uuid("project_id").references(() => cProjects.id, { onDelete: "set null" }),
    model: text("model"),
    effort: text("effort"),
    payload: jsonb("payload").notNull(),
    result: jsonb("result"),
    error: text("error"),
    /** 出错的类别(offline / timeout / codex / rejected / cancelled …),界面按它给提示 */
    errorCode: text("error_code"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    claimedAt: timestamp("claimed_at", { withTimezone: true }),
    finishedAt: timestamp("finished_at", { withTimezone: true }),
    deadlineAt: timestamp("deadline_at", { withTimezone: true }).notNull(),
    leaseUntil: timestamp("lease_until", { withTimezone: true }),
  },
  (t) => [
    index("c_codex_link_jobs_queue").on(t.userId, t.status, t.createdAt),
    index("c_codex_link_jobs_deadline").on(t.status, t.deadlineAt),
    check("c_codex_link_jobs_kind", sql`${t.kind} in ('text', 'image', 'step')`),
    check("c_codex_link_jobs_status", sql`${t.status} in ('queued', 'running', 'done', 'failed', 'cancelled', 'expired')`),
  ],
);

export type CAiPlanFeatureRow = typeof cAiPlanFeatures.$inferSelect;
export type CCodexLinkDeviceRow = typeof cCodexLinkDevices.$inferSelect;
export type CCodexLinkJobRow = typeof cCodexLinkJobs.$inferSelect;
export type CCodexLinkPrefsRow = typeof cCodexLinkPrefs.$inferSelect;

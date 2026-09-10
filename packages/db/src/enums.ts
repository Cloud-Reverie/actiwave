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

// ---------- 内容域(c_ 表;ADR-015) ----------

/** 项目状态(ADR-028 三态):draft 可编辑;published 已发布(对外只读,经版本快照);offline 已下线(版本保留,再发布出新版) */
export const PROJECT_STATUS_VALUES = ["draft", "published", "offline"] as const;
/** 可见性:private 仅作者 / unlisted 有链接可访 / public 公开列表 */
export const PROJECT_VISIBILITY_VALUES = ["private", "unlisted", "public"] as const;
/** 实体卡类型:开放集合,MVP 消费 character/scene;item/custom 为预留(解析端宽容) */
export const CODEX_ENTITY_TYPE_VALUES = ["character", "scene", "item", "custom"] as const;
/** 资产类型与生成状态(平台侧,不进 DSL) */
export const ASSET_KIND_VALUES = ["image", "video", "audio", "other"] as const;
export const ASSET_STATUS_VALUES = ["pending", "generating", "ready", "failed"] as const;
/** 资产来源:ai=生成产物(库内 AI 子树,不可改删);upload=用户上传 */
export const ASSET_SOURCE_VALUES = ["ai", "upload"] as const;
/** 资产库目录类型:user=用户自建;system=AI 子树等系统目录(采纳流程自动物化,只读) */
export const ASSET_FOLDER_KIND_VALUES = ["user", "system"] as const;
/** LLM 模型模态(模型注册;chat=对话/文本,image=图片生成) */
export const LLM_MODALITY_VALUES = ["chat", "image", "audio", "video", "embedding"] as const;
/** 编辑历史来源 */
export const REVISION_SOURCE_VALUES = ["autosave", "manual", "restore"] as const;
/** 导出任务状态(构建域 worker 推进):pending 已入队 / running 构建中 / done 产物就绪 / failed 失败 */
export const EXPORT_STATUS_VALUES = ["pending", "running", "done", "failed"] as const;
/** 导出目标形态(追加式):macos-app=Mac 应用包;后续 steam / windows-app 等 */
export const EXPORT_TARGET_VALUES = ["macos-app"] as const;

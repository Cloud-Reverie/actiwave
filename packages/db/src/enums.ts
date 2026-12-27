/**
 * 枚举值的唯一源头:DB pgEnum 与 API zod 契约都从这里展开。
 * (readonly tuple:pgEnum 展开成可变元组,z.enum 直接吃 readonly)
 * 本文件零依赖,单独作为 `@actiwave/db/enums` 出口:契约(会打进浏览器与导出 App)只从这里取值,
 * 不要从包根取,包根同一个模块里还有全部表定义(P-115)。
 */
export const GENDER_VALUES = [
  "male",
  "female",
  "other",
  "undisclosed",
] as const;
/** locked=连续登录失败被锁(ADR-041 防爆破;懒自动解锁 + admin 可提前解锁);deleted=用户自助删除账号(ADR-049,已清空可识别信息) */
export const USER_STATUS_VALUES = ["active", "banned", "locked", "deleted"] as const;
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
/** 配额作用域(ADR-041 成本闸门):platform 全平台 / tier 会员档 / user 单用户覆盖 */
export const LLM_BUDGET_SCOPE_VALUES = ["platform", "tier", "user"] as const;
/** 配额周期(ADR-041):自然日历对齐(日=UTC 0 点 / 周=周一 / 月=月初) */
export const LLM_BUDGET_PERIOD_VALUES = ["daily", "weekly", "monthly"] as const;
/** 编辑历史来源 */
export const REVISION_SOURCE_VALUES = ["autosave", "manual", "restore"] as const;
/** 导出任务状态(构建域 worker 推进):pending 已入队 / running 构建中 / done 产物就绪 / failed 失败 */
export const EXPORT_STATUS_VALUES = ["pending", "running", "done", "failed"] as const;
/** 导出目标形态(追加式):macos-app=Mac 应用包;windows-app=Windows 便携包(ADR-047);android-app=安卓 APK(ADR-099);后续 steam 等 */
export const EXPORT_TARGET_VALUES = ["macos-app", "windows-app", "android-app"] as const;
/** 各目标产物的文件名后缀(存储键、下载地址都以它结尾) */
export const EXPORT_ARTIFACT_SUFFIX = {
  "macos-app": ".app.zip",
  "windows-app": ".windows.zip",
  "android-app": ".apk",
} as const satisfies Record<(typeof EXPORT_TARGET_VALUES)[number], string>;

/** 计费调用身份:calling 后结果不明不能自动重提,materializing 可续传已返回产物。 */
export const GENERATION_EXECUTION_STATUS_VALUES = ["queued", "running", "calling", "submitted", "materializing", "succeeded", "failed", "needs_reconciliation"] as const;
export const BUDGET_MODE_VALUES = ['shadow', 'enforce'] as const;
/**
 * 账本一行的状态(ADR-084):held 已预占(含渠道已出结果、正在取回) / settled 已结算 / released 已释放(没发生费用) /
 * needs_reconciliation 待核对(结果不明,预占不放) / undelivered 未交付(渠道收了费、平台没取回产物:成本照记,不向创作者收)
 */
export const AI_LEDGER_STATUS_VALUES = ['held', 'settled', 'released', 'needs_reconciliation', 'undelivered'] as const;
/** 一次调用的来源(ADR-084):手动点的、某次批量、小秘书的某一轮、平台自己发起的 */
export const AI_CALL_ORIGIN_VALUES = ['manual', 'batch', 'assistant', 'platform'] as const;
/** 渠道账单的来源:账单接口自动读取 / 后台手填 */
export const AI_BILL_SOURCE_VALUES = ['api', 'manual'] as const;

// ---------- 点数、额度池与套餐(ADR-085) ----------

/** 挑池顺序的发起方:手动点的(含批量)、小秘书发起的。平台自己发起的不扣创作者的池子 */
export const AI_INITIATOR_VALUES = ['manual', 'assistant'] as const;
/** 套餐里额度池的周期:按天 / 按周(周一起)/ 按月(1 号起),都按 UTC 零点换期 */
export const AI_POOL_PERIOD_VALUES = ['daily', 'weekly', 'monthly'] as const;
/** 额度池的来源:套餐发放 / 管理员赠送 / 加购(收费后) / 活动 / 常驻补偿池 */
export const AI_POOL_SOURCE_VALUES = ['plan', 'gift', 'purchase', 'event', 'compensation'] as const;
/**
 * 点数的一次变动:hold 预占(负) / settle 结算(实扣与预占的差) / release 释放(退回预占) /
 * refund 未交付退还(退回原池子或常驻补偿池) / adjust 后台调整(加减点数、收回、补偿)
 */
export const AI_CREDIT_MOVE_KIND_VALUES = ['hold', 'settle', 'release', 'refund', 'adjust'] as const;
/** 售价的定法:按成本乘系数 / 手填点数 */
export const AI_PRICE_MODE_VALUES = ['coefficient', 'manual'] as const;
/** 平台保险丝:手动发起每天的成本上限、小秘书发起每天的成本上限、在途上限 */
export const AI_FUSE_VALUES = ['manual', 'assistant', 'inflight'] as const;

export const BLOB_STATE_VALUES = ['ready', 'deleting', 'deleted', 'missing'] as const;

// ---------- 内容安全与客户端(ADR-049) ----------

/** 举报原因 */
export const REPORT_REASON_VALUES = ["sexual", "violence", "hate", "illegal", "copyright", "spam", "other"] as const;
/** 举报处理状态:open 待处理;dismissed 驳回;actioned 已下架作品 */
export const REPORT_STATUS_VALUES = ["open", "dismissed", "actioned"] as const;

// ---------- 游玩埋点(ADR-062) ----------

/**
 * 事件类型:start 开始游玩(key = new 新开局 / resume 读档 / replay 从回放点重玩)、shot 进入分镜(key = 分镜 id)、
 * choice 做出选择(key = 选项 id,ms = 选择卡停留时长)、chapter 在选路页挑了一章(key = 章节 id,ms = 选路页停留时长,ADR-097)、ending 到达结局(key = 结局分镜 id)、gallery 打开回廊、
 * codex 打开图鉴(第二期起)、load 首屏加载时长(ms)。新增类型需改 ADR-062。
 */
export const PLAY_EVENT_TYPE_VALUES = ["start", "shot", "choice", "chapter", "ending", "gallery", "codex", "load"] as const;
/** 上报端:网页播放页;导出 App 默认不上报,留值备用 */
export const PLAY_PLATFORM_VALUES = ["web", "app"] as const;

// ---------- 作品内容多语言(ADR-074) ----------

/** 译文条目的种类:text 文字;media 素材的语言版本(value = 语言版本资产 id);voice 配音(第 4 期起) */
export const LOCALIZATION_KIND_VALUES = ["text", "media", "voice"] as const;
/** 译文从哪来:human 作者写的或改过;ai AI 翻译(没改过) */
export const LOCALIZATION_ORIGIN_VALUES = ["human", "ai"] as const;

// ---------- AI 小秘书(ADR-086) ----------

export const ASSISTANT_THREAD_STATUS_VALUES = ["active", "archived"] as const;
export const ASSISTANT_MESSAGE_ROLE_VALUES = ["user", "assistant", "toolResult"] as const;
/**
 * 一轮的状态:queued 排队、running 在跑、waiting 等用户回答或确认、completed 正常结束、
 * cancelled 用户停止、failed 出错、interrupted 进程重启或部署打断(心跳超时判定,可以续跑)
 */
export const ASSISTANT_RUN_STATUS_VALUES = ["queued", "running", "waiting", "completed", "cancelled", "failed", "interrupted"] as const;
export const ASSISTANT_CHANGESET_STATUS_VALUES = ["pending", "applied", "discarded", "undone"] as const;
export const ASSISTANT_MODE_VALUES = ["preview", "direct"] as const;

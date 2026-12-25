import {
  CodexLinkActivitySchema,
  type CodexLinkActivity,
  CodexLinkConnectSchema,
  CodexLinkFallbackSchema,
  CodexLinkPrefsSchema,
  CodexLinkStatusSchema,
  type CodexLinkConnect,
  type CodexLinkFallback,
  type CodexLinkPrefs,
  type CodexLinkPrefsPatch,
  type CodexLinkStatus,
  AssistantAdminSettingsSchema,
  AssistantAuditPageSchema,
  AssistantAuditRunDetailSchema,
  AssistantActionStateSchema,
  AssistantApplyResultSchema,
  AssistantChangesetSchema,
  AssistantEventSchema,
  AssistantRunSchema,
  AssistantStatusSchema,
  AssistantThreadDetailSchema,
  AssistantThreadSchema,
  AssistantUndoResultSchema,
  AssistantChangeListSchema,
  AssistantCustomPersonaSchema,
  AssistantMemoViewSchema,
  AssistantPersonaPreviewSchema,
  AssistantPersonasSchema,
  AssistantThreadListSchema,
  AssistantUsageViewSchema,
  type AssistantChangeList,
  type AssistantChangeListQuery,
  type AssistantCustomPersona,
  type AssistantMemoView,
  type AssistantPersonaPreview,
  type AssistantPersonas,
  type AssistantPersonaSave,
  type AssistantThreadList,
  type AssistantThreadListQuery,
  type AssistantUsageQuery,
  type AssistantUsageView,
  type CustomPersonaInput,
  type AssistantAdminSettings,
  type AssistantAuditPage,
  type AssistantAuditQuery,
  type AssistantAuditRunDetail,
  type AssistantApply,
  type AssistantActionState,
  type AssistantActionConfirm,
  type AssistantApplyResult,
  type AssistantChangeset,
  type AssistantEvent,
  type AssistantPrefsPatch,
  type AssistantRun,
  type AssistantRunCreate,
  type AssistantSettingsPatch,
  type AssistantStatus,
  type AssistantThread,
  type AssistantThreadDetail,
  type AssistantUndo,
  type AssistantUndoResult,
} from "./contract";
import {
  localizationGetEndpoint,
  localizationSaveEndpoint,
  localizationAiEndpoint,
  localizationVoicesEndpoint,
  localizationVoiceSettleEndpoint,
  LocalizationVoiceResultSchema,
  LocalizationVoiceSettleResultSchema,
  type LocalizationVoiceResult,
  type LocalizationVoiceSettleResult,
  LocalizationViewSchema,
  LocalizationSaveResultSchema,
  LocalizationAiResultSchema,
  type LocalizationView,
  type LocalizationSaveInput,
  type LocalizationSaveResult,
  type LocalizationAiResult,
  codexEntryDraftEndpoint,
  codexLabelsDraftEndpoint,
  endingHintDraftEndpoint,
  echoesDraftEndpoint,
  EchoesDraftSchema,
  type EchoesDraft,
  type EchoesDraftRequest,
  recapDraftEndpoint,
  RecapDraftSchema,
  type RecapDraft,
  type RecapDraftRequest,
  CodexEntryDraftSchema,
  CodexLabelsDraftSchema,
  EndingHintDraftSchema,
  type CodexEntryDraft,
  type CodexEntryDraftRequest,
  type CodexLabelsDraft,
  type CodexLabelsDraftRequest,
  type EndingHintDraft,
  type EndingHintDraftRequest,
  themeGenerateEndpoint,
  themePresetListEndpoint,
  themePresetCreateEndpoint,
  themePresetDeleteEndpoint,
  ThemeGenerateResultSchema,
  ThemePresetSchema,
  type ThemeGenerateInput,
  type ThemeGenerateResult,
  type ThemePresetItem,
  type ThemePresetCreateInput,
  AdminUserPageSchema,
  AuthCanResponseSchema,
  AuthResultSchema,
  PublicUserSchema,
  RoleDetailSchema,
  RoleRuleSchema,
  RoleRulesViewSchema,
  RoleViewSchema,
  authCanEndpoint,
  creatorProjectCreateEndpoint,
  creatorProjectDeleteEndpoint,
  creatorProjectGetEndpoint,
  creatorProjectGraphEndpoint,
  creatorProjectGraphSaveEndpoint,
  creatorProjectLayoutSaveEndpoint,
  creatorProjectRouteSaveEndpoint,
  creatorProjectListEndpoint,
  creatorProjectUpdateEndpoint,
  creatorShotCreateEndpoint,
  creatorShotGetEndpoint,
  creatorShotOpsEndpoint,
  creatorShotRestorePointsEndpoint,
  creatorShotRestorePointEndpoint,
  creatorShotRestoreEndpoint,
  type ShotOpsInput,
  type ShotOpsResult,
  type RestorePointList,
  type RestorePointDetail,
  type ShotRestoreResult,
  creatorGraphHistoryEndpoint,
  creatorGraphRestoreEndpoint,
  creatorVariableUsageEndpoint,
  creatorCodexListEndpoint,
  creatorCodexAppearancesEndpoint,
  CodexAppearancesSchema,
  type CodexAppearances,
  creatorCodexCopyEndpoint,
  creatorCodexCreateEndpoint,
  creatorCodexDeleteEndpoint,
  creatorCodexUpdateEndpoint,
  creatorCodexSlotSetEndpoint,
  codexGenerateEndpoint,
  codexImagesEndpoint,
  codexPromptWriteEndpoint,
  CodexGenerateResultSchema,
  CodexImagesSchema,
  CodexPromptWriteResultSchema,
  type CodexGenerateInput,
  type CodexGenerateResult,
  type CodexImages,
  type CodexPromptWriteInput,
  type CodexPromptWriteResult,
  type ImageModelsQuery,
  creatorPromptWriteEndpoint,
  creatorPromptWriteCancelEndpoint,
  creatorTextModelsEndpoint,
  PromptWriteResultSchema,
  type PromptWriteInput,
  type PromptWriteResult,
  TextModelOptionSchema,
  type TextModelOption,
  creatorStorylinesEndpoint,
  creatorStorylineCreateEndpoint,
  creatorStorylineUpdateEndpoint,
  creatorStorylineDeleteEndpoint,
  creatorSelectionSaveEndpoint,
  castSaveEndpoint, type CastSaveInput,
  creatorPlaydataEndpoint,
  creatorThemeArtEndpoint,
  ThemeArtSchema,
  type ThemeArt,
  creatorScriptExportEndpoint,
  creatorScriptImportEndpoint,
  creatorScriptOverwriteEndpoint,
  creatorPublishEndpoint,
  creatorOfflineEndpoint,
  wizardPolishEndpoint,
  wizardCreateEndpoint,
  WizardPolishResultSchema,
  WizardTemplateSchema,
  type WizardTemplate,
  type WizardPolishResult,
  type WizardPolishInput,
  type WizardGenerateInput,
  type WizardCreateInput,
  creatorExportsCreateEndpoint,
  creatorExportsListEndpoint,
  ExportJobSchema,
  type ExportJob,
  type ExportTarget,
  worksListEndpoint,
  worksDetailEndpoint,
  worksBundleEndpoint,
  worksManifestEndpoint,
  worksPlayEventsEndpoint,
  type PlayEventBatch,
  adminReportsListEndpoint,
  adminReportHandleEndpoint,
  adminTakedownReleaseEndpoint,
  worksReportEndpoint,
  cloudSaveGetEndpoint,
  cloudSavePutEndpoint,
  cloudSaveDeleteEndpoint,
  blocksListEndpoint,
  blockAddEndpoint,
  blockRemoveEndpoint,
  accountDeleteEndpoint,
  type AdminReport,
  type AdminReportHandleInput,
  type BlockedUser,
  type CloudSave,
  type CloudSavePutInput,
  type CloudSaveSlot,
  type CloudSavePutResult,
  type WorkReportInput,
  WorkManifestSchema,
  type WorkManifest,
  worksRemixEndpoint,
  WorksRemixResponseSchema,
  SampleWorkViewSchema,
  type SampleWorkView,
  AdminSampleWorkSchema,
  type AdminSampleWork,
  StorylinesViewSchema,
  StorylineSummarySchema,
  WorksListItemSchema,
  WorksDetailSchema,
  CodexEntityInfoSchema,
  GraphHistoryItemSchema,
  GraphLayoutSchema,
  RouteSavedSchema,
  ShotSummarySchema,
  ProjectDetailSchema, ProjectOverviewSchema, creatorProjectOverviewEndpoint, type ProjectOverview, WorkProgressSchema, workProgressEndpoint, workProgressMarkEndpoint, type WorkProgress, type WorkProgressMark, type ProjectListQuery,
  ProjectGraphSchema,
  ProjectSummarySchema,
  PagedSchema,
  adminUserCreateEndpoint,
  adminUserDeleteEndpoint,
  adminUserGetEndpoint,
  adminUserListEndpoint,
  adminUserUnlockEndpoint,
  adminUserUpdateEndpoint,
  authLoginEndpoint,
  authRegisterEndpoint,
  becomeCreatorEndpoint,
  creatorJoinEndpoint,
  CreatorJoinSchema,
  wikiFactsEndpoint,
  WikiFactsSchema,
  WikiQuestionPageSchema,
  WikiQuestionSchema,
  type WikiFactsDto,
  type WikiQuestion,
  type WikiQuestionPage,
  type WikiQuestionQuery,
  type CreatorJoin,
  changePasswordEndpoint,
  meEndpoint,
  roleCreateEndpoint,
  roleDeleteEndpoint,
  roleGetEndpoint,
  roleListEndpoint,
  roleRuleCreateEndpoint,
  roleRuleDeleteEndpoint,
  roleRuleUpdateEndpoint,
  roleRulesListEndpoint,
  roleUpdateEndpoint,
  updateMeEndpoint,
  type AdminCreateUserInput,
  type AdminUpdateUserInput,
  type AdminUserPage,
  type AuthResult,
  type BecomeCreatorInput,
  type ChangePasswordInput,
  type LoginInput,
  type PublicUser,
  type RegisterInput,
  type RoleDetail,
  type RoleCreateInput,
  type ProjectCreateInput,
  type ProjectDetail,
  type ScriptImportResult,
  type ProjectGraph,
  type ProjectSummary,
  type ProjectUpdateInput,
  type GraphLayout,
  type RouteSaveInput,
  type RouteSaved,
  type GraphSaveInput,
  type GraphHistoryItem,
  type ShotCreateInput,
  type ShotSummary,
  type VariableUsage,
  type VariableUsageByLine,
  type CodexEntityInfo,
  type CodexEntityCreateInput,
  type CodexEntityUpdateInput,
  type CodexSlotSetInput,
  type ShotDetail,
  type StorylineCreateInput,
  type StorylineUpdateInput,
  type StorylinesView,
  type StorylineSummary,
  type ProjectSelection,
  type WorksDetail,
  type WorksListItem,
  type WorksRemixResponse,
  type RoleRule,
  type RoleRulesView,
  type RoleUpdateInput,
  type RoleView,
  fillPath,
  type UpdateMeInput,
  AiChannelInfoSchema,
  AiChannelTestResultSchema,
  AiModelInfoSchema,
  AiPriceVersionSchema,
  type AiChannelCreateInput,
  type AiChannelUpdateInput,
  type AiChannelTestResult,
  type AiModelCreateInput,
  type AiModelUpdateInput,
  type AiModelCopyInput,
  AiSkillInfoSchema,
  type AiSkillUpdateInput,
  MyCreditsSchema, PlansSchema, PlanDetailSchema, PlanPreviewSchema, PoolTypesSchema, GiftListSchema, GiftPreviewSchema,
  UserCreditsSchema, UserPlanPreviewSchema, NewUserConfigSchema, PriceSettingsSchema, FuseSchema,
  type MyCredits, type Plans, type PlanDetail, type PlanDetailQuery, type PlanPreview, type PlanInput, type PlanSave, type PoolTypes,
  type PoolTypeInput, type PickOrderInput, type Initiator, type GiftList, type GiftPreview, type GiftInput, type UserCredits,
  type UserPlanPreview, type UserPlanPreviewInput, type UserPlanInput, type CompensationInput, type NewUserConfig, type NewUserInput,
  type PriceSettings, type FuseState, type FuseInput,
  UsageOverviewSchema, UsageReportSchema, LedgerPageSchema, LedgerDetailSchema, PendingListSchema, LedgerAdjustmentSchema,
  ChannelBillsSchema, BillRefreshResultSchema, MyUsageSchema, WorkSpendSchema, ModelBillSchema, type ModelBill,
  type UsageOverview, type UsageReport, type UsageReportQuery, type LedgerPage, type LedgerQuery, type LedgerDetail, type PendingList,
  type LedgerAdjustment, type ReconcileInput, type ChannelBills, type ChannelMonthInput, type BillRefreshResult,
  type MyUsage, type MyUsageQuery, type WorkSpend,
  llmEndpoints,
  monitorServicesEndpoint,
  MonitorSnapshotSchema,
  builderPingEndpoint,
  type BuilderPingInput,
  type MonitorSnapshot,
  assetEndpoints,
  AssetInfoSchema,
  AssetTaskSchema,
  TaskQueueItemSchema,
  type TaskQueueItem,
  assetAdoptEndpoint,
  voiceBatchEndpoint,
  echoVoiceBatchEndpoint,
  EchoVoiceBatchResultSchema,
  type EchoVoiceBatchResult,
  recapVoiceBatchEndpoint,
  RecapVoiceBatchResultSchema,
  type RecapVoiceBatchResult,
  storylineBackdropGenerateEndpoint,
  chapterBackdropGenerateEndpoint,
  routeMapGenerateEndpoint,
  type RouteMapGenerateInput,
  BackdropGenerateResultSchema,
  type BackdropGenerateInput,
  type BackdropGenerateResult,
  voicePreviewEndpoint,
  VoiceBatchResultSchema,
  type VoiceBatchResult,
  assetBeatListEndpoint,
  frameWallEndpoint,
  FrameWallSchema,
  beatVideoGenerateEndpoint,
  nodeImageGenerateEndpoint,
  nodeRoundsEndpoint,
  boardBatchEndpoint,
  BoardBatchResultSchema,
  BoardGenerateResultSchema,
  NodeRoundSchema,
  videoModelsEndpoint,
  VideoModelOptionSchema,
  imageModelsEndpoint,
  ImageModelOptionSchema,
  assetGetEndpoint,
  assetRetryEndpoint,
  assetTaskListEndpoint,
  assetLibraryEndpoint,
  assetFileListEndpoint,
  assetFolderCreateEndpoint,
  assetFolderDeleteEndpoint,
  assetUploadEndpoint,
  assetDeleteEndpoint,
  AssetLibrarySchema,
  AssetFileSchema,
  AssetFolderSchema,
} from "./contract";
import type { PlayProblem } from "@actiwave/dsl";
import type { PlayBundle } from "@actiwave/runtime-core";
import type {
  BoardBatchInput,
  BoardBatchResult,
  BoardGenerateInput,
  BoardGenerateResult,
  NodeRound,
  FrameWall,
  VideoModelOption,
  ImageModelOption,
  AssetInfo,
  AssetTask,
  AssetFile,
  AssetFolder,
  AssetFolderCreateInput,
  AssetLibrary,
  AiChannelInfo,
  AiModelInfo,
  AiPriceVersion,
  AiSkillInfo,
} from "./contract";
import { z } from "zod";

// ---------- 错误模型 ----------

/** 分页信封(无过滤维度的列表用) */
export interface AdminUserPageLike<T> {
  items: T[];
  total: number;
  page: number;
  pageSize: number;
}

export interface ApiIssue {
  path: string;
  message: string;
}

/** 「我的 Codex」这次没做成(ADR-092):原因、哪个技能、给人看的说明。平台不会自动换模型,由创作者选「重试」或「改用平台模型」 */
export interface LocalModelProblem {
  reason: "offline" | "timeout" | "codex" | "quota" | "rejected" | "cancelled" | "unsupported" | "disabled";
  skill: string;
  message: string;
}
/** 创作者对本机失败的选择:重试 / 这一次改用平台模型 / 不做了 */
export type LocalModelChoice = "retry" | "platform" | "cancel";

export class ApiError extends Error {
  readonly status: number;
  readonly issues: ApiIssue[];
  /** 服务端/网络层原文(排查用,不给用户看);message 是 friendlyApiMessage 处理后的中文 */
  readonly detail: string;
  /** 「我的 Codex」失败时才有 */
  readonly localModel?: LocalModelProblem;
  /** 试玩、发布被拦时要改的地方(ADR-094) */
  readonly problems: PlayProblem[];

  constructor(status: number, message: string, issues: ApiIssue[] = [], localModel?: LocalModelProblem, problems: PlayProblem[] = []) {
    super(friendlyApiMessage(status, message));
    this.name = "ApiError";
    this.status = status;
    this.issues = issues;
    this.detail = message;
    if (localModel) this.localModel = localModel;
    this.problems = problems;
  }
}

/** 错误响应体里的本机失败(code = local_model) */
export function localModelProblemOf(body: unknown): LocalModelProblem | undefined {
  const o = (body ?? {}) as { code?: unknown; reason?: unknown; skill?: unknown; message?: unknown };
  if (o.code !== "local_model" || typeof o.reason !== "string") return undefined;
  return { reason: o.reason as LocalModelProblem["reason"], skill: typeof o.skill === "string" ? o.skill : "", message: typeof o.message === "string" ? cjkPunctuation(o.message) : "" };
}

const CJK = /[\u4e00-\u9fff]/;

/** 按状态码给的兜底中文(服务端原文不是中文、或含内部标识时用) */
function statusMessage(status: number): string {
  if (status === 0) return "网络连接失败，请检查网络后重试";
  if (status === 400) return "填写的内容有误，请检查后重试";
  if (status === 401) return "登录已过期，请重新登录";
  if (status === 403) return "没有权限进行这个操作";
  if (status === 404) return "要找的内容不存在，可能已被删除";
  if (status === 409) return "内容已被其他操作更新，请刷新后重试";
  if (status === 413) return "文件太大了，请换一个小一点的文件";
  if (status === 429) return "操作太频繁，请稍后再试";
  if (status >= 500) return "服务器开小差了，请稍后重试";
  return `请求没有成功（${status}），请稍后重试`;
}

/**
 * 把服务端/网络层报错转成给用户看的中文:
 * 服务端已写好的中文提示原样保留;英文原文(框架默认报错、网络异常)与带内部标识的提示换成按状态码的说明。
 */
export function friendlyApiMessage(status: number, raw: string): string {
  const text = raw.trim();
  if (/未配置模型路由/.test(text)) return "这个 AI 功能还没有配置好，请联系管理员";
  if (text === "参数校验失败") return statusMessage(400);
  if (status === 0 || !CJK.test(text)) return statusMessage(status);
  return cjkPunctuation(text);
}

/** 服务端中文报错里夹着的半角标点换成全角(只换贴着汉字的,数字、英文、路径不动) */
export function cjkPunctuation(text: string): string {
  const han = "\u3400-\u9fff";
  return text
    .replace(new RegExp(`\\(([^()]*[${han}][^()]*)\\)`, "g"), "（$1）")
    .replace(new RegExp(`([${han}）」])\\s*([,:;?!])`, "g"), (_, a: string, p: string) => a + FULL[p])
    .replace(new RegExp(`([,:;])\\s*([${han}「（])`, "g"), (_, p: string, b: string) => FULL[p] + b);
}
const FULL: Record<string, string> = { ",": "，", ":": "：", ";": "；", "?": "？", "!": "！" };

// ---------- 配置 ----------

export interface ApiClientConfig {
  /** "" = 同源(dev 走 vite 代理,生产走 nginx,都是同源 /api) */
  baseUrl?: string;
  getToken?: () => string | null;
  /** 任意请求收到 401 时回调(应用负责清 token 并跳登录) */
  onUnauthorized?: () => void;
  /**
   * 文字调用交给「我的 Codex」失败时问创作者(ADR-092):retry 原样再发,platform 带上 x-ai-route: platform 再发一次,
   * cancel 照常抛错。没配置时照常抛错。原因是 disabled(作品选的「我的 Codex」用不了)时不问,照常抛错。
   */
  onLocalModelError?: (problem: LocalModelProblem) => Promise<LocalModelChoice>;
}

/** 本机失败时按创作者的选择重发;返回 null = 不重发 */
async function localRetry(problem: LocalModelProblem | undefined): Promise<"platform" | "retry" | null> {
  if (!problem || problem.reason === "disabled" || problem.reason === "cancelled" || !config.onLocalModelError) return null;
  const choice = await config.onLocalModelError(problem);
  return choice === "cancel" ? null : choice;
}

const defaults: ApiClientConfig = { baseUrl: "" };
let config: ApiClientConfig = defaults;

export function configureApi(cfg: ApiClientConfig): void {
  config = { ...config, ...cfg };
}

export function getApiConfig(): Readonly<ApiClientConfig> {
  return config;
}

// ---------- 请求 ----------

interface ErrorBody {
  message?: unknown;
  issues?: Array<{ path?: unknown; message?: unknown }>;
  problems?: PlayProblem[];
}

/** 查询参数:去掉空值后按 URLSearchParams 编码 */
function searchOf(q: object): string {
  const out = new URLSearchParams();
  for (const [k, v] of Object.entries(q)) if (v !== undefined && v !== null && v !== '') out.set(k, String(v));
  return out.toString();
}

async function request<T>(
  method: string,
  path: string,
  body?: unknown,
  route?: "platform",
): Promise<T> {
  const headers: Record<string, string> = {};
  if (body !== undefined) headers["content-type"] = "application/json";
  const token = config.getToken?.();
  if (token) headers.authorization = `Bearer ${token}`;
  if (route) headers["x-ai-route"] = route;

  let res: Response;
  try {
    res = await fetch(config.baseUrl + path, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch (err) {
    throw new ApiError(0, `network: ${(err as Error).message}`);
  }

  try {
    return await handleResponse<T>(res);
  } catch (err) {
    const again = err instanceof ApiError ? await localRetry(err.localModel) : null;
    if (again === "retry") return request<T>(method, path, body, route);
    if (again === "platform") return request<T>(method, path, body, "platform");
    throw err;
  }
}

/** 流式接口(SSE)的请求头:登录、JSON、「改用平台模型」 */
function streamHeaders(route?: "platform"): Record<string, string> {
  const t = config.getToken?.();
  return { ...(t ? { authorization: `Bearer ${t}` } : {}), "Content-Type": "application/json", ...(route ? { "x-ai-route": route } : {}) };
}

/** 响应 → 数据/ApiError(request 与 multipart 上传共用) */
async function handleResponse<T>(res: Response): Promise<T> {
  if (res.status === 401) config.onUnauthorized?.();

  const text = await res.text();
  let data: unknown = null;
  if (text) {
    try {
      data = JSON.parse(text);
    } catch {
      // 非 JSON 响应体,保持 null
    }
  }

  if (!res.ok) {
    const obj = (data ?? {}) as ErrorBody;
    const message =
      typeof obj.message === "string"
        ? obj.message
        : Array.isArray(obj.message)
          ? obj.message.join("; ")
          : `请求失败(${res.status})`;
    const issues: ApiIssue[] = Array.isArray(obj.issues)
      ? obj.issues.map((i) => ({
          path: String(i?.path ?? ""),
          message: String(i?.message ?? ""),
        }))
      : [];
    throw new ApiError(res.status, message, issues, localModelProblemOf(data), Array.isArray(obj.problems) ? obj.problems : []);
  }
  return data as T;
}

// ---------- 端点(响应经契约 schema 运行时校验) ----------

export const api = {
  register: (input: RegisterInput): Promise<AuthResult> =>
    request("POST", authRegisterEndpoint.path, input).then((d) =>
      AuthResultSchema.parse(d),
    ),
  login: (input: LoginInput): Promise<AuthResult> =>
    request("POST", authLoginEndpoint.path, input).then((d) => AuthResultSchema.parse(d)),
  me: (): Promise<PublicUser> => request("GET", meEndpoint.path),
  /** 自助开通创作者现在怎么走:要不要邀请码 */
  /** Wiki 里会变的数字;没登录也能读 */
  wikiFacts: (): Promise<WikiFactsDto> => request("GET", wikiFactsEndpoint.path).then((d) => WikiFactsSchema.parse(d)),
  creatorJoin: (): Promise<CreatorJoin> => request("GET", creatorJoinEndpoint.path).then((d) => CreatorJoinSchema.parse(d)),
  /** 自助开通创作者(幂等) */
  becomeCreator: (input: BecomeCreatorInput = {}): Promise<PublicUser> =>
    request("POST", becomeCreatorEndpoint.path, input).then((d) => PublicUserSchema.parse(d)),
  updateMe: (patch: UpdateMeInput): Promise<PublicUser> =>
    request("PATCH", updateMeEndpoint.path, patch),
  /** 自助改密(ADR-041):旧密码错 400 */
  changePassword: (input: ChangePasswordInput): Promise<PublicUser> =>
    request("POST", changePasswordEndpoint.path, input),

  // ---------- 管理端(admin:user:manage) ----------
  /** 自查:当前用户对给定路径+方法是否放行(页面守卫/菜单显隐用,ADR-012) */
  can: (path: string, method = "GET"): Promise<{ allowed: boolean }> =>
    request(
      "GET",
      `${authCanEndpoint.path}?path=${encodeURIComponent(path)}&method=${encodeURIComponent(method)}`,
    ).then((d) => AuthCanResponseSchema.parse(d)),

  // ---------- 创作端 · 我的作品 ----------
  creatorProjects: (query: ProjectListQuery): Promise<AdminUserPageLike<ProjectSummary>> =>
    request(
      "GET",
      `${creatorProjectListEndpoint.path}?${new URLSearchParams({page:String(query.page),pageSize:String(query.pageSize),...(query.q ? {q:query.q}:{}),...(query.status ? {status:query.status}:{}),...(query.visibility ? {visibility:query.visibility}:{})})}`,
    ).then((d) => PagedSchema(ProjectSummarySchema).parse(d)),
  creatorOverview: (id:string):Promise<ProjectOverview> => request("GET",fillPath(creatorProjectOverviewEndpoint.path,{id})).then(d=>ProjectOverviewSchema.parse(d)),
  creatorWorkProgress: (id: string): Promise<WorkProgress> => request("GET", fillPath(workProgressEndpoint.path, { id })).then((d) => WorkProgressSchema.parse(d)),
  /** 跳过一步,或记下刚从头试玩过草稿 */
  creatorMarkProgress: (id: string, input: WorkProgressMark): Promise<WorkProgress> =>
    request("POST", fillPath(workProgressMarkEndpoint.path, { id }), input).then((d) => WorkProgressSchema.parse(d)),
  creatorProject: (id: string): Promise<ProjectDetail> =>
    request("GET", fillPath(creatorProjectGetEndpoint.path, { id })).then((d) =>
      ProjectDetailSchema.parse(d),
    ),
  creatorProjectGraph: (id: string, storyline?: string): Promise<ProjectGraph> =>
    request(
      "GET",
      `${fillPath(creatorProjectGraphEndpoint.path, { id })}${storyline ? `?storyline=${encodeURIComponent(storyline)}` : ""}`,
    ).then((d) => ProjectGraphSchema.parse(d)),
  /** 保存剧情流分支图(整图快照;baseVersion 不匹配服务端 409) */
  creatorSaveProjectGraph: (id: string, input: GraphSaveInput, storyline?: string): Promise<ProjectGraph> =>
    request(
      "PUT",
      `${fillPath(creatorProjectGraphSaveEndpoint.path, { id })}${storyline ? `?storyline=${encodeURIComponent(storyline)}` : ""}`,
      input,
    ).then((d) => ProjectGraphSchema.parse(d)),
  /** 保存画布布局(视图态,自动保存;后写赢) */
  creatorSaveProjectLayout: (id: string, layout: GraphLayout, storyline?: string): Promise<{ ok: boolean }> =>
    request(
      "PUT",
      `${fillPath(creatorProjectLayoutSaveEndpoint.path, { id })}${storyline ? `?storyline=${encodeURIComponent(storyline)}` : ""}`,
      layout,
    ),
  /** 保存章节路线(ADR-097;baseVersion 不匹配服务端 409) */
  creatorSaveChapterRoute: (id: string, input: RouteSaveInput, storyline?: string): Promise<RouteSaved> =>
    request(
      "PUT",
      `${fillPath(creatorProjectRouteSaveEndpoint.path, { id })}${storyline ? `?storyline=${encodeURIComponent(storyline)}` : ""}`,
      input,
    ).then((d) => RouteSavedSchema.parse(d)),
  /** 快速创建分镜(画布添加分镜节点;服务端补占位 beats/场景) */
  creatorCreateShot: (id: string, input: ShotCreateInput): Promise<ShotSummary> =>
    request("POST", fillPath(creatorShotCreateEndpoint.path, { id }), input).then((d) =>
      ShotSummarySchema.parse(d),
    ),
  /** 剧情流历史版本列表(新→旧) */
  creatorGraphHistory: (id: string, storyline?: string): Promise<{ items: GraphHistoryItem[] }> =>
    request(
      "GET",
      `${fillPath(creatorGraphHistoryEndpoint.path, { id })}${storyline ? `?storyline=${encodeURIComponent(storyline)}` : ""}`,
    ).then((d) => d as { items: GraphHistoryItem[] }),
  /** 恢复历史版本(乐观锁沿用 baseVersion;返回恢复后的画布数据) */
  creatorRestoreGraph: (id: string, historyId: string, baseVersion: number, storyline?: string): Promise<ProjectGraph> =>
    request(
      "PUT",
      `${fillPath(creatorGraphRestoreEndpoint.path, { id, historyId })}${storyline ? `?storyline=${encodeURIComponent(storyline)}` : ""}`,
      { baseVersion },
    ).then((d) => ProjectGraphSchema.parse(d)),
  /** 设定集实体卡列表(设定集画布) */
  creatorCodexList: (id: string): Promise<{ entities: CodexEntityInfo[] }> =>
    request("GET", fillPath(creatorCodexListEndpoint.path, { id })).then((d) =>
      z.object({ entities: z.array(CodexEntityInfoSchema) }).parse(d),
    ),
  /** 设定集关系数据(人物与场景详情的出场 / 常同场) */
  creatorCodexAppearances: (id: string): Promise<CodexAppearances> =>
    request("GET", fillPath(creatorCodexAppearancesEndpoint.path, { id })).then((d) => CodexAppearancesSchema.parse(d)),
  /** 新建实体卡 */
  creatorCodexCreate: (id: string, input: CodexEntityCreateInput): Promise<CodexEntityInfo> =>
    request("POST", fillPath(creatorCodexCreateEndpoint.path, { id }), input).then((d) =>
      CodexEntityInfoSchema.parse(d),
    ),
  /** 复制一个设定条目(图和设定都带上) */
  creatorCodexCopy: (id: string, slug: string): Promise<CodexEntityInfo> =>
    request("POST", fillPath(creatorCodexCopyEndpoint.path, { id, slug })).then((d) => CodexEntityInfoSchema.parse(d)),
  /** 删除一个设定条目;还有地方用着它时 409,说明在哪 */
  creatorCodexDelete: (id: string, slug: string): Promise<{ ok: true }> =>
    request("DELETE", fillPath(creatorCodexDeleteEndpoint.path, { id, slug })).then((d) => z.object({ ok: z.literal(true) }).parse(d)),
  /** 编辑实体卡(名称/profile) */
  creatorCodexUpdate: (id: string, slug: string, input: CodexEntityUpdateInput): Promise<CodexEntityInfo> =>
    request("PATCH", fillPath(creatorCodexUpdateEndpoint.path, { id, slug }), input).then((d) =>
      CodexEntityInfoSchema.parse(d),
    ),
  /** 变量引用计数(扫守卫/效果;usage 总数 + byLine 逐剧情线分解) */
  creatorVariableUsage: (id: string): Promise<{ usage: VariableUsage; byLine: VariableUsageByLine }> =>
    request("GET", fillPath(creatorVariableUsageEndpoint.path, { id })).then(
      (d) => d as { usage: VariableUsage; byLine: VariableUsageByLine },
    ),
  /** 分镜全量(分镜画布页:Shot + 实体轻表) */
  creatorShotGet: (id: string, slug: string): Promise<ShotDetail> =>
    request("GET", fillPath(creatorShotGetEndpoint.path, { id, slug })).then((d) => d as ShotDetail),
  /** 分镜保存(ADR-080):一批带旧值的操作,回包是每个操作的结局和库里的最新内容 */
  creatorShotOps: (id: string, slug: string, input: ShotOpsInput): Promise<ShotOpsResult> =>
    request("POST", fillPath(creatorShotOpsEndpoint.path, { id, slug }), input).then((d) => d as ShotOpsResult),
  /** 分镜恢复点列表(保留 30 天,新的在前) */
  creatorShotRestorePoints: (id: string, slug: string): Promise<RestorePointList> =>
    request("GET", fillPath(creatorShotRestorePointsEndpoint.path, { id, slug })).then((d) => d as RestorePointList),
  /** 预览一个恢复点 */
  creatorShotRestorePoint: (id: string, slug: string, pointId: string): Promise<RestorePointDetail> =>
    request("GET", fillPath(creatorShotRestorePointEndpoint.path, { id, slug, pointId })).then((d) => d as RestorePointDetail),
  /** 恢复到这个恢复点(先给现在的内容留一个恢复点) */
  creatorShotRestore: (id: string, slug: string, pointId: string): Promise<ShotRestoreResult> =>
    request("POST", fillPath(creatorShotRestoreEndpoint.path, { id, slug, pointId })).then((d) => d as ShotRestoreResult),
  /** 编辑分镜(标题/导演意图;画布双击分镜卡) */
  // ---------- 作品主题(ADR-053 T7) ----------

  /** AI 生成 3 套主题候选(同步,约 20~60s;走预算预占) */
  creatorThemeGenerate: (id: string, input: ThemeGenerateInput): Promise<ThemeGenerateResult> =>
    request("POST", fillPath(themeGenerateEndpoint.path, { id }), input).then((d) => ThemeGenerateResultSchema.parse(d)),
  /** AI 起草图鉴资料(同步;只返回草稿,不写库) */
  creatorDraftCodexEntry: (id: string, input: CodexEntryDraftRequest): Promise<CodexEntryDraft> =>
    request("POST", fillPath(codexEntryDraftEndpoint.path, { id }), input).then((d) => CodexEntryDraftSchema.parse(d)),
  /** AI 起草三套图鉴名称 */
  creatorDraftCodexLabels: (id: string, input: CodexLabelsDraftRequest = {}): Promise<CodexLabelsDraft> =>
    request("POST", fillPath(codexLabelsDraftEndpoint.path, { id }), input).then((d) => CodexLabelsDraftSchema.parse(d)),
  /** AI 起草结局提示并推荐关键选择 */
  creatorDraftEndingHint: (id: string, input: EndingHintDraftRequest): Promise<EndingHintDraft> =>
    request("POST", fillPath(endingHintDraftEndpoint.path, { id }), input).then((d) => EndingHintDraftSchema.parse(d)),
  /** AI 起草回响(ADR-063 C7):只返回草稿,采用后填进回响面板 */
  creatorDraftEchoes: (id: string, input: EchoesDraftRequest): Promise<EchoesDraft> =>
    request("POST", fillPath(echoesDraftEndpoint.path, { id }), input).then((d) => EchoesDraftSchema.parse(d)),
  /** AI 起草章节结算(ADR-064 E3):完成事件与带条件的人物评语;不写库 */
  creatorDraftRecap: (id: string, input: RecapDraftRequest): Promise<RecapDraft> =>
    request("POST", fillPath(recapDraftEndpoint.path, { id }), input).then((d) => RecapDraftSchema.parse(d)),
  creatorThemePresets: (): Promise<{ items: ThemePresetItem[] }> =>
    request("GET", themePresetListEndpoint.path).then((d) => z.object({ items: z.array(ThemePresetSchema) }).parse(d)),
  creatorThemePresetCreate: (input: ThemePresetCreateInput): Promise<ThemePresetItem> =>
    request("POST", themePresetCreateEndpoint.path, input).then((d) => ThemePresetSchema.parse(d)),
  creatorThemePresetDelete: (presetId: string): Promise<{ ok: boolean }> =>
    request("DELETE", fillPath(themePresetDeleteEndpoint.path, { presetId })).then((d) => d as { ok: boolean }),
  // ---------- 新建向导(ADR-038) ----------

  /** 向导·润色叙事根/画风(同步,30~60s;结果填回表单可再编辑) */
  wizardPolish: (input: WizardPolishInput): Promise<WizardPolishResult> =>
    request("POST", wizardPolishEndpoint.path, input).then((d) => WizardPolishResultSchema.parse(d)),

  /** 向导·SSE 生成完整模板:两段 skill 顺序(design→story),阶段事件+心跳;失败不自动重试 */
  wizardGenerateStream: async function* (
    input: WizardGenerateInput,
    signal?: AbortSignal,
  ): AsyncGenerator<
    | { type: "stage"; stage: "design" | "shots" | "endings"; label: string }
    | { type: "ping" }
    | { type: "done"; result: WizardTemplate }
    | { type: "error"; message: string }
  > {
    let route: "platform" | undefined;
    // 「我的 Codex」失败(ADR-092):按创作者的选择从头再来一次
    attempt: for (;;) {
      const res = await fetch(`${getApiConfig().baseUrl}/api/creator/projects/wizard/generate`, {
        method: "POST",
        headers: streamHeaders(route),
        body: JSON.stringify(input),
        signal,
      });
      if (!res.ok || !res.body) {
        const text = await res.text().catch(() => "");
        throw new Error(`向导生成请求失败 ${res.status}: ${text.slice(0, 200)}`);
      }
      const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
      let buf = "";
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        buf += value;
        let nl: number;
        while ((nl = buf.indexOf("\n")) >= 0) {
          const line = buf.slice(0, nl).trim();
          buf = buf.slice(nl + 1);
          if (!line.startsWith("data:")) continue;
          const payload = line.slice(5).trim();
          if (!payload) continue;
          const ev = JSON.parse(payload);
          if (ev.type === "done") ev.result = WizardTemplateSchema.parse(ev.result);
          if (ev.type === "error") {
            const again = await localRetry(localModelProblemOf(ev));
            if (again) {
              await reader.cancel().catch(() => undefined);
              if (again === "platform") route = "platform";
              continue attempt;
            }
          }
          yield ev;
        }
      }
      return;
    }
  },

  /** 向导·从模板创建作品(事务),返回新作品 id */
  wizardCreateProject: (input: WizardCreateInput): Promise<{ id: string }> =>
    request("POST", wizardCreateEndpoint.path, input).then((d) => z.object({ id: z.uuid() }).parse(d)),

  creatorCreateProject: (input: ProjectCreateInput): Promise<ProjectDetail> =>
    request("POST", creatorProjectCreateEndpoint.path, input).then((d) =>
      ProjectDetailSchema.parse(d),
    ),
  creatorUpdateProject: (id: string, patch: ProjectUpdateInput): Promise<ProjectDetail> =>
    request("PATCH", fillPath(creatorProjectUpdateEndpoint.path, { id }), patch).then(
      (d) => ProjectDetailSchema.parse(d),
    ),
  creatorDeleteProject: (id: string): Promise<void> =>
    request("DELETE", fillPath(creatorProjectDeleteEndpoint.path, { id })).then(
      () => undefined,
    ),

  // ---------- 创作端 · 剧情流/选角/试玩/发布(ADR-028) ----------
  /** 剧情流列表 + 选角卡(项目画布) */
  creatorStorylines: (id: string): Promise<StorylinesView> =>
    request("GET", fillPath(creatorStorylinesEndpoint.path, { id })).then((d) => StorylinesViewSchema.parse(d)),
  creatorCreateStoryline: (id: string, input: StorylineCreateInput): Promise<StorylineSummary> =>
    request("POST", fillPath(creatorStorylineCreateEndpoint.path, { id }), input).then((d) =>
      StorylineSummarySchema.parse(d),
    ),
  /** 修改剧情流:改名、设或清除画卷背景(ADR-063 C9) */
  creatorUpdateStoryline: (id: string, slug: string, input: StorylineUpdateInput): Promise<StorylineSummary> =>
    request("PATCH", fillPath(creatorStorylineUpdateEndpoint.path, { id, slug }), input).then((d) =>
      StorylineSummarySchema.parse(d),
    ),
  creatorDeleteStoryline: (id: string, slug: string): Promise<{ ok: boolean }> =>
    request("DELETE", fillPath(creatorStorylineDeleteEndpoint.path, { id, slug })),
  creatorSaveCast: (id: string, input: CastSaveInput): Promise<StorylinesView> => request("POST", fillPath(castSaveEndpoint.path, { id }), input).then(d => StorylinesViewSchema.parse(d)),
  /** 保存选角卡(null 清除) */
  creatorSaveSelection: (id: string, selection: ProjectSelection | null, baseRevision: number): Promise<StorylinesView> =>
    request("PUT", fillPath(creatorSelectionSaveEndpoint.path, { id }), { selection, baseRevision }).then((d) =>
      StorylinesViewSchema.parse(d),
    ),
  // ---------- 创作端 · 作品内容多语言(ADR-074) ----------
  /** 某种语言的全部可译条目、译文与素材语言版本 */
  creatorLocalizations: (id: string, lang: string): Promise<LocalizationView> =>
    request("GET", fillPath(localizationGetEndpoint.path, { id, lang })).then((d) => LocalizationViewSchema.parse(d)),
  /** 按条目写入或删掉译文、素材语言版本(没列出的不动) */
  creatorSaveLocalizations: (id: string, lang: string, input: LocalizationSaveInput): Promise<LocalizationSaveResult> =>
    request("PUT", fillPath(localizationSaveEndpoint.path, { id, lang }), input).then((d) => LocalizationSaveResultSchema.parse(d)),
  /** AI 翻译下一批(先名字后正文),存下后返回还剩几条;反复调用直到 remaining 为 0 */
  creatorAiTranslate: (id: string, lang: string, input: { keys?: string[] } = {}): Promise<LocalizationAiResult> =>
    request("POST", fillPath(localizationAiEndpoint.path, { id, lang }), input).then((d) => LocalizationAiResultSchema.parse(d)),
  /** 按句生成译文配音(整批受理;配音立刻记在译文上,生成好后调 settle 收进作品) */
  creatorGenerateTranslationVoices: (id: string, lang: string, keys: string[]): Promise<LocalizationVoiceResult> =>
    request("POST", fillPath(localizationVoicesEndpoint.path, { id, lang }), { keys }).then((d) => LocalizationVoiceResultSchema.parse(d)),
  /** 把已生成好的译文配音收进作品 */
  creatorSettleTranslationVoices: (id: string, lang: string): Promise<LocalizationVoiceSettleResult> =>
    request("POST", fillPath(localizationVoiceSettleEndpoint.path, { id, lang }), {}).then((d) => LocalizationVoiceSettleResultSchema.parse(d)),
  /** 草稿试玩数据(实时读库组装;校验不过 400 带 issues) */
  creatorPlaydata: (id: string): Promise<PlayBundle> =>
    request("GET", fillPath(creatorPlaydataEndpoint.path, { id })).then((d) => d as PlayBundle),
  /** 作品主题自带的位图地址(预览用) */
  creatorThemeArt: (id: string): Promise<ThemeArt | null> =>
    request("GET", fillPath(creatorThemeArtEndpoint.path, { id })).then((d) => ThemeArtSchema.nullable().parse(d)),
  /** 导出剧本(ADR-059);version 缺省为草稿 */
  creatorExportScript: (id: string, version?: number): Promise<Record<string, unknown>> =>
    request("GET", `${fillPath(creatorScriptExportEndpoint.path, { id })}${version ? `?version=${version}` : ""}`),
  /** 导入剧本新建作品;校验不过 400,issues 逐条带文件位置 */
  creatorImportScript: (script: Record<string, unknown>): Promise<ScriptImportResult> =>
    request("POST", creatorScriptImportEndpoint.path, { script }),
  /** 导入剧本覆盖草稿 */
  creatorOverwriteScript: (id: string, script: Record<string, unknown>, baseRevision: number): Promise<ScriptImportResult> =>
    request("PUT", fillPath(creatorScriptOverwriteEndpoint.path, { id }), { script, baseRevision }),
  /** 发布(校验→版本快照;返回新版本号) */
  creatorPublish: (id: string, idempotencyKey: string, changelog?: string): Promise<{ version: number; publishedAt: string }> =>
    request("POST", fillPath(creatorPublishEndpoint.path, { id }), { idempotencyKey, ...(changelog ? { changelog } : {}) }).then(
      (d) => d as { version: number; publishedAt: string },
    ),
  /** 下线(status=offline;版本保留) */
  creatorOffline: (id: string): Promise<{ status: string }> =>
    request("POST", fillPath(creatorOfflineEndpoint.path, { id }), {}),

  // ---------- 导出 · 构建域(ADR-034;入队秒回,轮询到终态) ----------
  /** 发起导出(缺省 version=最新发布版本;秒回任务行) */
  projectExportCreate: (id: string, input?: { version?: number; target?: ExportTarget }): Promise<ExportJob> =>
    request("POST", fillPath(creatorExportsCreateEndpoint.path, { id }), input ?? {}).then((d) =>
      ExportJobSchema.parse(d),
    ),
  /** 导出任务列表(新→旧;轮询最新一条) */
  projectExportList: (id: string): Promise<{ items: ExportJob[] }> =>
    request("GET", fillPath(creatorExportsListEndpoint.path, { id })).then(
      (d) => z.object({ items: z.array(ExportJobSchema) }).parse(d),
    ),


  // ---------- 消费端 · 作品发现与播放(ADR-028,匿名) ----------
  worksList: (query: { cursor?: string; limit?: number; authorId?: string; q?:string; remixable?:boolean } = {}): Promise<{ items: WorksListItem[]; nextCursor: string | null }> =>
    request(
      "GET",
      `${worksListEndpoint.path}?${new URLSearchParams({
        ...(query.cursor ? { cursor: query.cursor } : {}),
        ...(query.limit ? { limit: String(query.limit) } : {}),
        ...(query.authorId ? { authorId: query.authorId } : {}),
        ...(query.q ? {q:query.q}:{}), ...(query.remixable === undefined ? {}:{remixable:String(query.remixable)}),
      })}`,
    ).then((d) => z.object({ items: z.array(WorksListItemSchema), nextCursor: z.string().nullable() }).parse(d)),
  worksDetail: (id: string): Promise<WorksDetail> =>
    request("GET", fillPath(worksDetailEndpoint.path, { id })).then((d) => WorksDetailSchema.parse(d)),
  /** 播放数据(version="latest" 或具体版本号;信封带版本号供存档隔离) */
  worksBundle: (id: string, version: string): Promise<{ version: number; bundle: PlayBundle }> =>
    request("GET", fillPath(worksBundleEndpoint.path, { id, version })).then(
      (d) => d as { version: number; bundle: PlayBundle },
    ),
  /**
   * 游玩埋点上报(ADR-062):不带登录令牌(匿名),keepalive 让页面关闭时也能发出;失败静默。
   * 只由网页播放页调用,导出 App 不上报。
   */
  worksPlayEvents: async (id: string, batch: PlayEventBatch): Promise<void> => {
    try {
      await fetch(config.baseUrl + fillPath(worksPlayEventsEndpoint.path, { id }), {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(batch),
        keepalive: true,
        credentials: "omit",
      });
    } catch {
      // 统计数据丢了不影响游玩
    }
  },
  // ---------- 移动端作品库相关(ADR-049) ----------
  worksReport: (id: string, input: WorkReportInput): Promise<void> =>
    request("POST", fillPath(worksReportEndpoint.path, { id }), input),
  cloudSaveGet: (projectId: string, slot: CloudSaveSlot = "auto"): Promise<{ save: CloudSave | null }> =>
    request("GET", `${fillPath(cloudSaveGetEndpoint.path, { projectId })}?slot=${slot}`),
  cloudSavePut: (projectId: string, input: CloudSavePutInput, slot: CloudSaveSlot = "auto"): Promise<CloudSavePutResult> =>
    request("PUT", `${fillPath(cloudSavePutEndpoint.path, { projectId })}?slot=${slot}`, input),
  cloudSaveDelete: (projectId: string, slot: CloudSaveSlot = "auto"): Promise<void> =>
    request("DELETE", `${fillPath(cloudSaveDeleteEndpoint.path, { projectId })}?slot=${slot}`),
  blocksList: (): Promise<{ items: BlockedUser[] }> => request("GET", blocksListEndpoint.path),
  blockAdd: (userId: string): Promise<void> => request("PUT", fillPath(blockAddEndpoint.path, { userId })),
  blockRemove: (userId: string): Promise<void> => request("DELETE", fillPath(blockRemoveEndpoint.path, { userId })),
  accountDelete: (password: string): Promise<void> => request("DELETE", accountDeleteEndpoint.path, { password }),
  adminReports: (status?: AdminReport["status"]): Promise<{ items: AdminReport[] }> =>
    request("GET", `${adminReportsListEndpoint.path}${status ? `?status=${status}` : ""}`),
  adminReportHandle: (id: string, input: AdminReportHandleInput): Promise<AdminReport> =>
    request("POST", fillPath(adminReportHandleEndpoint.path, { id }), input),
  adminTakedownRelease: (id: string): Promise<void> =>
    request("POST", fillPath(adminTakedownReleaseEndpoint.path, { id })),
  /** 作品包文件清单(移动端下载校验,ADR-049) */
  worksManifest: (id: string, version: string): Promise<WorkManifest> =>
    request("GET", fillPath(worksManifestEndpoint.path, { id, version })).then((d) => WorkManifestSchema.parse(d)),
  /** 我要改编:复制公开作品到自己的作品库(需创作者) */
  worksRemix: (id: string, sourceVersion: number): Promise<WorksRemixResponse> =>
    request("POST", fillPath(worksRemixEndpoint.path, { id }), { sourceVersion }).then((d) => WorksRemixResponseSchema.parse(d)),
  /** 新手示例作品 */
  sampleWork: (): Promise<SampleWorkView> => request("GET", "/api/creator/sample").then((d) => SampleWorkViewSchema.parse(d)),
  openSampleWork: (): Promise<WorksRemixResponse> => request("POST", "/api/creator/sample/open").then((d) => WorksRemixResponseSchema.parse(d)),
  adminSampleWork: (): Promise<AdminSampleWork> => request("GET", "/api/admin/sample").then((d) => AdminSampleWorkSchema.parse(d)),
  adminSetSampleWork: (projectId: string | null): Promise<AdminSampleWork> =>
    request("PUT", "/api/admin/sample", { projectId }).then((d) => AdminSampleWorkSchema.parse(d)),

  adminUsers: (query: { page: number; pageSize: number }): Promise<AdminUserPage> =>
    request(
      "GET",
      `${adminUserListEndpoint.path}?page=${query.page}&pageSize=${query.pageSize}`,
    ).then((d) => AdminUserPageSchema.parse(d)),
  adminUser: (id: string): Promise<PublicUser> =>
    request("GET", fillPath(adminUserGetEndpoint.path, { id })).then((d) =>
      PublicUserSchema.parse(d),
    ),
  adminCreateUser: (input: AdminCreateUserInput): Promise<PublicUser> =>
    request("POST", adminUserCreateEndpoint.path, input).then((d) =>
      PublicUserSchema.parse(d),
    ),
  adminUpdateUser: (id: string, patch: AdminUpdateUserInput): Promise<PublicUser> =>
    request("PATCH", fillPath(adminUserUpdateEndpoint.path, { id }), patch).then(
      (d) => PublicUserSchema.parse(d),
    ),
  /** 解锁账号(ADR-041 防爆破配套):清失败计数与锁定期 */
  adminUnlockUser: (id: string): Promise<PublicUser> =>
    request("POST", fillPath(adminUserUnlockEndpoint.path, { id })).then((d) =>
      PublicUserSchema.parse(d),
    ),
  adminDeleteUser: (id: string): Promise<void> =>
    request("DELETE", fillPath(adminUserDeleteEndpoint.path, { id })).then(
      () => undefined,
    ),

  // ---------- 管理端角色(admin:role:manage) ----------
  adminRoles: (): Promise<RoleView[]> =>
    request("GET", roleListEndpoint.path).then((d) =>
      z.array(RoleViewSchema).parse(d),
    ),
  adminRole: (key: string): Promise<RoleDetail> =>
    request("GET", fillPath(roleGetEndpoint.path, { key })).then((d) =>
      RoleDetailSchema.parse(d),
    ),
  adminUpdateRole: (
    key: string,
    patch: RoleUpdateInput,
  ): Promise<RoleDetail> =>
    request("PATCH", fillPath(roleUpdateEndpoint.path, { key }), patch).then(
      (d) => RoleDetailSchema.parse(d),
    ),
  adminCreateRole: (input: RoleCreateInput): Promise<RoleView> =>
    request("POST", roleCreateEndpoint.path, input).then((d) =>
      RoleViewSchema.parse(d),
    ),
  adminDeleteRole: (key: string): Promise<void> =>
    request("DELETE", fillPath(roleDeleteEndpoint.path, { key })).then(
      () => undefined,
    ),

  // ---------- LLM 管理面(ADR-019) ----------
  // ---------- 渠道与模型(ADR-082) ----------
  adminAiChannels: (): Promise<{ items: AiChannelInfo[] }> =>
    request("GET", "/api/admin/ai/channels").then((d) => z.object({ items: z.array(AiChannelInfoSchema) }).parse(d)),
  adminAiCreateChannel: (input: AiChannelCreateInput): Promise<{ id: string }> =>
    request("POST", "/api/admin/ai/channels", input).then((d) => z.object({ id: z.string().uuid() }).parse(d)),
  adminAiUpdateChannel: (id: string, input: AiChannelUpdateInput): Promise<{ ok: boolean }> =>
    request("PATCH", fillPath("/api/admin/ai/channels/{id}", { id }), input).then((d) => z.object({ ok: z.boolean() }).parse(d)),
  adminAiTestChannel: (id: string): Promise<AiChannelTestResult> =>
    request("POST", fillPath("/api/admin/ai/channels/{id}/test", { id })).then((d) => AiChannelTestResultSchema.parse(d)),
  adminAiDeleteChannel: (id: string): Promise<{ ok: boolean }> =>
    request("DELETE", fillPath("/api/admin/ai/channels/{id}", { id })).then((d) => z.object({ ok: z.boolean() }).parse(d)),
  adminAiModels: (): Promise<{ items: AiModelInfo[] }> =>
    request("GET", "/api/admin/ai/models").then((d) => z.object({ items: z.array(AiModelInfoSchema) }).parse(d)),
  adminAiCreateModel: (input: AiModelCreateInput): Promise<{ key: string }> =>
    request("POST", "/api/admin/ai/models", input).then((d) => z.object({ key: z.string() }).parse(d)),
  adminAiUpdateModel: (key: string, input: AiModelUpdateInput): Promise<{ ok: boolean }> =>
    request("PATCH", fillPath("/api/admin/ai/models/{key}", { key }), input).then((d) => z.object({ ok: z.boolean() }).parse(d)),
  adminAiModelPrices: (key: string): Promise<{ items: AiPriceVersion[] }> =>
    request("GET", fillPath("/api/admin/ai/models/{key}/prices", { key })).then((d) => z.object({ items: z.array(AiPriceVersionSchema) }).parse(d)),
  adminAiCopyModel: (key: string, input: AiModelCopyInput): Promise<{ key: string }> =>
    request("POST", fillPath("/api/admin/ai/models/{key}/copy", { key }), input).then((d) => z.object({ key: z.string() }).parse(d)),
  adminAiDeleteModel: (key: string): Promise<{ ok: boolean }> =>
    request("DELETE", fillPath("/api/admin/ai/models/{key}", { key })).then((d) => z.object({ ok: z.boolean() }).parse(d)),
  adminAiSkills: (): Promise<{ items: AiSkillInfo[] }> =>
    request("GET", "/api/admin/ai/skills").then((d) => z.object({ items: z.array(AiSkillInfoSchema) }).parse(d)),
  adminAiUpdateSkill: (skill: string, input: AiSkillUpdateInput): Promise<{ ok: boolean }> =>
    request("PATCH", fillPath("/api/admin/ai/skills/{skill}", { skill }), input).then((d) => z.object({ ok: z.boolean() }).parse(d)),
  // ---------- 点数、额度池与套餐(ADR-085) ----------
  creatorCredits: (): Promise<MyCredits> => request('GET', '/api/creator/credits').then(d => MyCreditsSchema.parse(d)),
  adminPlans: (): Promise<Plans> => request('GET', '/api/admin/ai/plans').then(d => PlansSchema.parse(d)),
  adminPlan: (id: string, q: PlanDetailQuery = {}): Promise<PlanDetail> =>
    request('GET', `${fillPath('/api/admin/ai/plans/{id}', { id })}?${searchOf(q)}`).then(d => PlanDetailSchema.parse(d)),
  adminCreatePlan: (body: PlanSave): Promise<{ id: string }> => request('POST', '/api/admin/ai/plans', body).then(d => z.object({ id: z.string() }).parse(d)),
  adminPreviewPlan: (id: string, body: PlanInput): Promise<PlanPreview> =>
    request('POST', fillPath('/api/admin/ai/plans/{id}/preview', { id }), body).then(d => PlanPreviewSchema.parse(d)),
  adminSavePlan: (id: string, body: PlanSave): Promise<{ ok: boolean }> =>
    request('PUT', fillPath('/api/admin/ai/plans/{id}', { id }), body).then(d => z.object({ ok: z.boolean() }).parse(d)),
  adminArchivePlan: (id: string, restore = false): Promise<{ ok: boolean }> =>
    request('POST', fillPath(restore ? '/api/admin/ai/plans/{id}/restore' : '/api/admin/ai/plans/{id}/archive', { id })).then(d => z.object({ ok: z.boolean() }).parse(d)),
  adminPoolTypes: (): Promise<PoolTypes> => request('GET', '/api/admin/ai/pool-types').then(d => PoolTypesSchema.parse(d)),
  adminCreatePoolType: (body: PoolTypeInput): Promise<{ id: string }> =>
    request('POST', '/api/admin/ai/pool-types', body).then(d => z.object({ id: z.string() }).parse(d)),
  adminUpdatePoolType: (id: string, body: PoolTypeInput): Promise<{ ok: boolean }> =>
    request('PATCH', fillPath('/api/admin/ai/pool-types/{id}', { id }), body).then(d => z.object({ ok: z.boolean() }).parse(d)),
  adminArchivePoolType: (id: string, restore = false): Promise<{ ok: boolean }> =>
    request('POST', fillPath(restore ? '/api/admin/ai/pool-types/{id}/restore' : '/api/admin/ai/pool-types/{id}/archive', { id })).then(d => z.object({ ok: z.boolean() }).parse(d)),
  adminSetPickOrder: (initiator: Initiator, body: PickOrderInput): Promise<{ ok: boolean }> =>
    request('PUT', fillPath('/api/admin/ai/pick-orders/{initiator}', { initiator }), body).then(d => z.object({ ok: z.boolean() }).parse(d)),
  adminGifts: (): Promise<GiftList> => request('GET', '/api/admin/ai/gifts').then(d => GiftListSchema.parse(d)),
  adminPreviewGift: (body: Omit<GiftInput, 'reason'> & { reason?: string }): Promise<GiftPreview> =>
    request('POST', '/api/admin/ai/gifts/preview', body).then(d => GiftPreviewSchema.parse(d)),
  adminSendGift: (body: GiftInput): Promise<{ changeId: string; users: number }> =>
    request('POST', '/api/admin/ai/gifts', body).then(d => z.object({ changeId: z.string(), users: z.number() }).parse(d)),
  adminRevokeGift: (changeId: string, reason: string): Promise<{ ok: boolean }> =>
    request('POST', fillPath('/api/admin/ai/gifts/{changeId}/revoke', { changeId }), { reason }).then(d => z.object({ ok: z.boolean() }).parse(d)),
  adminUserCredits: (id: string): Promise<UserCredits> =>
    request('GET', fillPath('/api/admin/ai/users/{id}/credits', { id })).then(d => UserCreditsSchema.parse(d)),
  adminCompensate: (id: string, body: CompensationInput): Promise<{ ok: boolean }> =>
    request('POST', fillPath('/api/admin/ai/users/{id}/compensation', { id }), body).then(d => z.object({ ok: z.boolean() }).parse(d)),
  adminPreviewUserPlan: (body: UserPlanPreviewInput): Promise<UserPlanPreview> =>
    request('POST', '/api/admin/ai/user-plans/preview', body).then(d => UserPlanPreviewSchema.parse(d)),
  adminSetUserPlan: (body: UserPlanInput): Promise<{ changed: number }> =>
    request('PUT', '/api/admin/ai/user-plans', body).then(d => z.object({ changed: z.number() }).parse(d)),
  adminNewUser: (): Promise<NewUserConfig> => request('GET', '/api/admin/ai/new-user').then(d => NewUserConfigSchema.parse(d)),
  adminSetNewUser: (body: NewUserInput): Promise<{ ok: boolean }> =>
    request('PUT', '/api/admin/ai/new-user', body).then(d => z.object({ ok: z.boolean() }).parse(d)),
  adminPriceSettings: (): Promise<PriceSettings> => request('GET', '/api/admin/ai/price-settings').then(d => PriceSettingsSchema.parse(d)),
  adminSetPriceSettings: (body: PriceSettings): Promise<{ ok: boolean; repriced: number }> =>
    request('PUT', '/api/admin/ai/price-settings', body).then(d => z.object({ ok: z.boolean(), repriced: z.number() }).parse(d)),
  adminFuse: (): Promise<FuseState> => request('GET', '/api/admin/ai/fuse').then(d => FuseSchema.parse(d)),
  adminSetFuse: (body: FuseInput): Promise<{ ok: boolean }> =>
    request('PUT', '/api/admin/ai/fuse', body).then(d => z.object({ ok: z.boolean() }).parse(d)),
  // ---------- 用量与对账(ADR-084) ----------
  adminUsageOverview: (): Promise<UsageOverview> => request('GET', '/api/admin/ai/usage/overview').then(d => UsageOverviewSchema.parse(d)),
  adminUsageReport: (q: UsageReportQuery): Promise<UsageReport> =>
    request('GET', `/api/admin/ai/usage/report?${searchOf(q)}`).then(d => UsageReportSchema.parse(d)),
  adminLedger: (q: LedgerQuery): Promise<LedgerPage> => request('GET', `/api/admin/ai/usage/ledger?${searchOf(q)}`).then(d => LedgerPageSchema.parse(d)),
  adminLedgerDetail: (id: string): Promise<LedgerDetail> =>
    request('GET', fillPath('/api/admin/ai/usage/ledger/{id}', { id })).then(d => LedgerDetailSchema.parse(d)),
  adminPendingCalls: (): Promise<PendingList> => request('GET', '/api/admin/ai/usage/pending').then(d => PendingListSchema.parse(d)),
  adminReconcile: (callId: string, body: ReconcileInput): Promise<LedgerAdjustment> =>
    request('POST', fillPath('/api/admin/ai/usage/pending/{callId}', { callId }), body).then(d => LedgerAdjustmentSchema.parse(d)),
  adminChannelBills: (month: string): Promise<ChannelBills> =>
    request('GET', `/api/admin/ai/usage/bills?${searchOf({ month })}`).then(d => ChannelBillsSchema.parse(d)),
  adminSetChannelMonth: (channelId: string, month: string, body: ChannelMonthInput): Promise<{ ok: boolean }> =>
    request('PUT', fillPath('/api/admin/ai/usage/bills/{channelId}/{month}', { channelId, month }), body).then(d => z.object({ ok: z.boolean() }).parse(d)),
  adminModelBill: (key: string, month: string): Promise<ModelBill> =>
    request('GET', `${fillPath('/api/admin/ai/usage/bills/models/{key}', { key })}?${searchOf({ month })}`).then(d => ModelBillSchema.parse(d)),
  adminRefreshBills: (): Promise<BillRefreshResult> => request('POST', '/api/admin/ai/usage/bills/refresh').then(d => BillRefreshResultSchema.parse(d)),
  creatorUsage: (q: MyUsageQuery): Promise<MyUsage> => request('GET', `/api/creator/usage?${searchOf(q)}`).then(d => MyUsageSchema.parse(d)),
  creatorWorkSpend: (projectId: string, days = 0): Promise<WorkSpend> =>
    request('GET', `${fillPath('/api/creator/projects/{id}/ai-spend', { id: projectId })}?${searchOf({ days })}`).then(d => WorkSpendSchema.parse(d)),
  /** 服务监控快照(ADR-036) */
  adminMonitorServices: (): Promise<MonitorSnapshot> =>
    request("GET", monitorServicesEndpoint.path).then((d) => MonitorSnapshotSchema.parse(d)),
  /** builder 心跳上报(监控;builder 专用,前端不用) */
  builderPing: (input: BuilderPingInput): Promise<{ ok: boolean }> =>
    request("POST", builderPingEndpoint.path, input).then((d) => z.object({ ok: z.boolean() }).parse(d)),

  // ---------- 资产(ADR-019 MVP#2) ----------
  /** 生成区可选的视频模型(ADR-078):能力与单价,画选项、估价用 */
  creatorVideoModels: (): Promise<{ items: VideoModelOption[] }> =>
    request("GET", videoModelsEndpoint.path).then((d) => z.object({ items: z.array(VideoModelOptionSchema) }).parse(d)),
  /** 可选的出图模型(开放给创作者的,加上还选着的已下线模型):缺省给 AI 图片节点,type 给某类设定条目的图 */
  creatorImageModels: (type?: ImageModelsQuery["type"]): Promise<{ items: ImageModelOption[] }> =>
    request("GET", `${imageModelsEndpoint.path}${type ? `?type=${type}` : ""}`).then((d) => z.object({ items: z.array(ImageModelOptionSchema) }).parse(d)),
  creatorGetAsset: (id: string, assetId: string): Promise<AssetInfo> =>
    request("GET", fillPath(assetGetEndpoint.path, { id, assetId })).then((d) => AssetInfoSchema.parse(d)),
  /** 对白配音(ADR-058):按已保存的分镜逐句建音频任务 */
  creatorGenerateVoices: (id: string, shotId: string, lines: Array<{ beatId: string; lineId: string }>): Promise<VoiceBatchResult> =>
    request("POST", fillPath(voiceBatchEndpoint.path, { id, shotId }), { lines }).then((d) => VoiceBatchResultSchema.parse(d)),
  /** 回响配音(ADR-063 C7):按已保存的结局分镜逐条建音频任务 */
  creatorGenerateEchoVoices: (id: string, shotId: string, echoes: number[]): Promise<EchoVoiceBatchResult> =>
    request("POST", fillPath(echoVoiceBatchEndpoint.path, { id, shotId }), { echoes }).then((d) => EchoVoiceBatchResultSchema.parse(d)),
  /** 章节结算评语配音(ADR-064 E3):按已保存的章节逐条建音频任务 */
  creatorGenerateRecapVoices: (id: string, chapterId: string, quotes: number[]): Promise<RecapVoiceBatchResult> =>
    request("POST", fillPath(recapVoiceBatchEndpoint.path, { id, chapterId }), { quotes }).then((d) => RecapVoiceBatchResultSchema.parse(d)),
  /** 画卷背景生成(ADR-063 C9):建图片任务,返回资产 id 与拼好的提示词 */
  creatorGenerateBackdrop: (id: string, slug: string, input: BackdropGenerateInput): Promise<BackdropGenerateResult> =>
    request("POST", fillPath(storylineBackdropGenerateEndpoint.path, { id, slug }), input).then((d) => BackdropGenerateResultSchema.parse(d)),
  /** 章节画卷背景生成(ADR-064 E7):同剧情线,提示词按本章各幕拼;章节须已保存 */
  creatorGenerateChapterBackdrop: (id: string, chapterId: string, input: BackdropGenerateInput): Promise<BackdropGenerateResult> =>
    request("POST", fillPath(chapterBackdropGenerateEndpoint.path, { id, chapterId }), input).then((d) => BackdropGenerateResultSchema.parse(d)),
  /** 选路页地图生成(ADR-097):建图片任务,返回资产 id 与拼好的提示词 */
  creatorGenerateRouteMap: (id: string, slug: string, input: RouteMapGenerateInput): Promise<BackdropGenerateResult> =>
    request("POST", fillPath(routeMapGenerateEndpoint.path, { id, slug }), input).then((d) => BackdropGenerateResultSchema.parse(d)),
  /** 音色试听(ADR-058) */
  creatorPreviewVoice: (id: string, voice: string): Promise<{ id: string }> =>
    request("POST", fillPath(voicePreviewEndpoint.path, { id }), { voice }).then((d) => z.object({ id: z.string().uuid() }).parse(d)),
  /** 采纳画卷背景、选路页地图、配音等;设定条目的图用 creatorCodexSetSlot 换 */
  creatorAdoptAsset: (id: string, assetId: string): Promise<{ ok: boolean; url: string }> =>
    request("POST", fillPath(assetAdoptEndpoint.path, { id, assetId })).then((d) =>
      z.object({ ok: z.boolean(), url: z.string() }).parse(d),
    ),
  /** 重试失败任务:图组只补失败槽位(agent 按 items[].ext 判断),已成功的不重生成 */
  /** route = platform:「我的 Codex」出的图改用平台模型重试(ADR-092 第三期) */
  creatorRetryAsset: (id: string, assetId: string, route?: "platform"): Promise<{ ok: boolean }> =>
    request("POST", fillPath(assetRetryEndpoint.path, { id, assetId }), undefined, route).then((d) =>
      z.object({ ok: z.boolean() }).parse(d),
    ),
  /** 任务队列:本用户的 agent 生成任务全量(进行中/完成/失败) */
  creatorTasks: (limit = 50): Promise<{ items: TaskQueueItem[] }> =>
    request("GET", `${assetTaskListEndpoint.path}?limit=${limit}`).then((d) =>
      z.object({ items: z.array(TaskQueueItemSchema) }).parse(d),
    ),
  /** 按拍查产物(分镜弹层恢复首帧/视频任务;新→旧,首帧=image 视频=video 各取最新) */
  creatorBeatAssets: (id: string, shotId: string, beatId: string): Promise<{ assets: AssetInfo[]; chosenFrameId?: string | null }> =>
    request(
      "GET",
      `${fillPath(assetBeatListEndpoint.path, { id })}?shotId=${encodeURIComponent(shotId)}&beatId=${encodeURIComponent(beatId)}`,
    ).then((d) => z.object({ assets: z.array(AssetInfoSchema), chosenFrameId: z.string().nullable().optional() }).parse(d)),
  /** 画面与视频:全部拍 + 最新首帧/视频状态 */
  creatorFrameWall: (id: string): Promise<FrameWall> => request("GET", fillPath(frameWallEndpoint.path, { id })).then((d) => FrameWallSchema.parse(d)),
  /** 按画布板生成这一拍的视频(第 2A 期):要确认的返回问题,版本号对不上 409 */
  creatorBeatVideo: (id: string, slug: string, beatId: string, input: BoardGenerateInput): Promise<BoardGenerateResult> =>
    request("POST", fillPath(beatVideoGenerateEndpoint.path, { id, slug, beatId }), input).then((d) => BoardGenerateResultSchema.parse(d)),
  /** AI 图片节点出一轮候选(第 2A 期) */
  creatorNodeImage: (id: string, slug: string, nodeId: string, input: BoardGenerateInput): Promise<BoardGenerateResult> =>
    request("POST", fillPath(nodeImageGenerateEndpoint.path, { id, slug, nodeId }), input).then((d) => BoardGenerateResultSchema.parse(d)),
  /** 这一镜各个 AI 图片节点出过的各轮候选 */
  creatorNodeRounds: (id: string, slug: string): Promise<{ nodes: Array<{ nodeId: string; rounds: NodeRound[] }> }> =>
    request("GET", fillPath(nodeRoundsEndpoint.path, { id, slug })).then((d) =>
      z.object({ nodes: z.array(z.object({ nodeId: z.string(), rounds: z.array(NodeRoundSchema) })) }).parse(d),
    ),
  /** 批量出首帧或生成视频(第 2A 期,画布板口径):preview 只要汇总;回答之后整批受理 */
  creatorBoardBatch: (id: string, input: BoardBatchInput): Promise<BoardBatchResult> =>
    request("POST", fillPath(boardBatchEndpoint.path, { id }), input).then((d) => BoardBatchResultSchema.parse(d)),
  /** 设定条目的各张图(ADR-098):出图设置、出过的各轮候选、哪些分镜照着它画 */
  creatorCodexImages: (id: string, slug: string): Promise<CodexImages> =>
    request("GET", fillPath(codexImagesEndpoint.path, { id, slug })).then((d) => CodexImagesSchema.parse(d)),
  /** 给设定条目出图:一轮、几个角度、一次给很多人物定长相;preview 只要汇总 */
  creatorCodexGenerate: (id: string, input: CodexGenerateInput): Promise<CodexGenerateResult> =>
    request("POST", fillPath(codexGenerateEndpoint.path, { id }), input).then((d) => CodexGenerateResultSchema.parse(d)),
  /** AI 写设定图的画面提示词:写好后服务端直接存到这一格;停止用 creatorPromptWriteCancel */
  creatorCodexPromptWrite: (id: string, slug: string, input: CodexPromptWriteInput): Promise<CodexPromptWriteResult> =>
    request("POST", fillPath(codexPromptWriteEndpoint.path, { id, slug }), input).then((d) => CodexPromptWriteResultSchema.parse(d)),

  // ---------- 资产库(ADR-025) ----------

  /** 目录内容(子目录+文件卡;folderId 缺省=项目根) */
  creatorAssetLibrary: (id: string, folderId?: string): Promise<AssetLibrary> =>
    request("GET", `${fillPath(assetLibraryEndpoint.path, { id })}${folderId ? `?folderId=${folderId}` : ""}`).then((d) =>
      AssetLibrarySchema.parse(d),
    ),
  /** 全项目可引用文件扁平列表(实体卡选图浮层) */
  creatorAssetFiles: (
    id: string,
    kind: "image" | "video" | "audio" | "other" = "image",
  ): Promise<{ files: AssetFile[] }> =>
    request("GET", `${fillPath(assetFileListEndpoint.path, { id })}?kind=${kind}`).then((d) =>
      z.object({ files: z.array(AssetFileSchema) }).parse(d),
    ),
  creatorAssetFolderCreate: (id: string, input: AssetFolderCreateInput): Promise<AssetFolder> =>
    request("POST", fillPath(assetFolderCreateEndpoint.path, { id }), input).then((d) =>
      AssetFolderSchema.parse(d),
    ),
  creatorAssetFolderDelete: (id: string, folderId: string): Promise<{ ok: boolean }> =>
    request("DELETE", fillPath(assetFolderDeleteEndpoint.path, { id, folderId })).then((d) =>
      z.object({ ok: z.boolean() }).parse(d),
    ),
  creatorDeleteAsset: (id: string, assetId: string): Promise<{ ok: boolean }> =>
    request("DELETE", fillPath(assetDeleteEndpoint.path, { id, assetId })).then((d) =>
      z.object({ ok: z.boolean() }).parse(d),
    ),
  /** multipart 上传:FormData 交浏览器设 boundary,不进 request(JSON)管道 */
  creatorUploadAssets: async (
    id: string,
    files: File[],
    folderId?: string,
    /** 上传进度 0~1(传了才走 XHR;fetch 拿不到上行进度) */
    onProgress?: (fraction: number) => void,
  ): Promise<{ files: AssetFile[] }> => {
    const form = new FormData();
    for (const f of files) form.append("files", f, f.name);
    const token = config.getToken?.();
    const qs = folderId ? `?folderId=${folderId}` : "";
    const url = `${config.baseUrl}${fillPath(assetUploadEndpoint.path, { id })}${qs}`;
    let res: Response;
    try {
      res =
        onProgress && typeof XMLHttpRequest !== "undefined"
          ? await new Promise<Response>((resolve, reject) => {
              const xhr = new XMLHttpRequest();
              xhr.open("POST", url);
              if (token) xhr.setRequestHeader("authorization", `Bearer ${token}`);
              xhr.upload.onprogress = (e) => {
                if (e.lengthComputable) onProgress(e.loaded / e.total);
              };
              xhr.onload = () => resolve(new Response(xhr.responseText, { status: xhr.status }));
              xhr.onerror = () => reject(new Error("连接中断"));
              xhr.send(form);
            })
          : await fetch(url, {
              method: "POST",
              headers: token ? { authorization: `Bearer ${token}` } : undefined,
              body: form,
            });
    } catch (err) {
      throw new ApiError(0, `network: ${(err as Error).message}`);
    }
    const data = await handleResponse(res);
    return z.object({ files: z.array(AssetFileSchema) }).parse(data);
  },
  /** 换一格的图(定妆照、其他角度、定场图…),当场生效;assetId=null 清空 */
  creatorCodexSetSlot: (id: string, slug: string, input: CodexSlotSetInput): Promise<CodexEntityInfo> =>
    request("PUT", fillPath(creatorCodexSlotSetEndpoint.path, { id, slug }), input).then((d) =>
      CodexEntityInfoSchema.parse(d),
    ),

  /** AI 写提示词(第 2B 期):写好后服务端直接写入;要等 30~90 秒 */
  creatorPromptWrite: (id: string, slug: string, input: PromptWriteInput): Promise<PromptWriteResult> =>
    request("POST", fillPath(creatorPromptWriteEndpoint.path, { id, slug }), input).then((d) => PromptWriteResultSchema.parse(d) as PromptWriteResult),
  /** 停止一次 AI 写提示词 */
  creatorPromptWriteCancel: (id: string, writeId: string): Promise<{ cancelled: boolean }> =>
    request("POST", fillPath(creatorPromptWriteCancelEndpoint.path, { id, writeId })).then((d) => z.object({ cancelled: z.boolean() }).parse(d)),
  /** 写提示词可选的文本模型 */
  creatorTextModels: (): Promise<{ items: TextModelOption[] }> =>
    request("GET", creatorTextModelsEndpoint.path).then((d) => z.object({ items: z.array(TextModelOptionSchema) }).parse(d)),

  /** 执行创作端 AI skill(SSE 流式):增量已滤推理段;用 fetch 流解析,不进 request 管道 */
  runSkillStream: async function* (
    projectId: string,
    skill: string,
    input: Record<string, unknown>,
    signal?: AbortSignal,
  ): AsyncGenerator<{ type: "delta"; text: string } | { type: "done"; usage?: { promptTokens: number; completionTokens: number } } | { type: "error"; message: string }> {
    let route: "platform" | undefined;
    let res: Response;
    // 「我的 Codex」失败(ADR-092,出字之前):按创作者的选择再发一次
    for (;;) {
      res = await fetch(`${getApiConfig().baseUrl}/api/creator/projects/${projectId}/ai/${skill}`, {
        method: "POST",
        headers: streamHeaders(route),
        body: JSON.stringify({ input }),
        signal,
      });
      if (res.ok && res.body) break;
      const text = await res.text().catch(() => "");
      let body: unknown = null;
      try { body = JSON.parse(text); } catch { /* 非 JSON */ }
      const problem = localModelProblemOf(body);
      const again = await localRetry(problem);
      if (again === "platform") route = "platform";
      if (again) continue;
      if (problem) throw new ApiError(res.status, problem.message, [], problem);
      throw new Error(`AI skill 请求失败 ${res.status}: ${text.slice(0, 200)}`);
    }
    if (!res.body) throw new Error("AI skill 请求没有返回内容");
    const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
    let buf = "";
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      buf += value;
      let nl: number;
      while ((nl = buf.indexOf("\n")) >= 0) {
        const line = buf.slice(0, nl).trim();
        buf = buf.slice(nl + 1);
        if (!line.startsWith("data:")) continue;
        const payload = line.slice(5).trim();
        if (!payload) continue;
        yield JSON.parse(payload);
      }
    }
  },

  // ---------- 接入我的 Codex(ADR-092) ----------
  codexLinkStatus: (): Promise<CodexLinkStatus> =>
    request("GET", "/api/creator/codex-link/status").then((d) => CodexLinkStatusSchema.parse(d)),
  codexLinkConnect: (): Promise<CodexLinkConnect> =>
    request("POST", "/api/creator/codex-link/connect").then((d) => CodexLinkConnectSchema.parse(d)),
  codexLinkDisconnect: (): Promise<{ ok: true }> =>
    request("DELETE", "/api/creator/codex-link/device").then((d) => z.object({ ok: z.literal(true) }).parse(d)),
  codexLinkSavePrefs: (patch: CodexLinkPrefsPatch): Promise<CodexLinkPrefs> =>
    request("PUT", "/api/creator/codex-link/prefs", patch).then((d) => CodexLinkPrefsSchema.parse(d)),
  codexLinkActivity: (): Promise<CodexLinkActivity> =>
    request("GET", "/api/creator/codex-link/activity").then((d) => CodexLinkActivitySchema.parse(d)),
  codexLinkFallback: (skill: string): Promise<CodexLinkFallback> =>
    request("GET", `/api/creator/codex-link/fallback?${searchOf({ skill })}`).then((d) => CodexLinkFallbackSchema.parse(d)),

  // ---------- AI 小秘书(ADR-086) ----------
  assistantStatus: (): Promise<AssistantStatus> =>
    request("GET", "/api/creator/assistant/status").then((d) => AssistantStatusSchema.parse(d)),
  assistantPatchPrefs: (patch: AssistantPrefsPatch): Promise<AssistantStatus> =>
    request("PATCH", "/api/creator/assistant/prefs", patch).then((d) => AssistantStatusSchema.parse(d)),
  /** 对话列表:给了作品只看这部作品的,不给就是所有作品的;默认进行中的 */
  assistantThreads: (q: AssistantThreadListQuery = {}): Promise<AssistantThreadList> =>
    request("GET", `/api/creator/assistant/threads?${searchOf(q)}`).then((d) => AssistantThreadListSchema.parse(d)),
  assistantChanges: (q: AssistantChangeListQuery = {}): Promise<AssistantChangeList> =>
    request("GET", `/api/creator/assistant/changesets?${searchOf(q)}`).then((d) => AssistantChangeListSchema.parse(d)),
  assistantMemos: (): Promise<{ items: AssistantMemoView[] }> =>
    request("GET", "/api/creator/assistant/memos").then((d) => z.object({ items: z.array(AssistantMemoViewSchema) }).parse(d)),
  assistantMemo: (projectId: string): Promise<AssistantMemoView> =>
    request("GET", `/api/creator/assistant/memos/${encodeURIComponent(projectId)}`).then((d) => AssistantMemoViewSchema.parse(d)),
  assistantPutMemo: (projectId: string, memo: string): Promise<AssistantMemoView> =>
    request("PUT", `/api/creator/assistant/memos/${encodeURIComponent(projectId)}`, { memo }).then((d) => AssistantMemoViewSchema.parse(d)),
  assistantUsage: (q: AssistantUsageQuery = {}): Promise<AssistantUsageView> =>
    request("GET", `/api/creator/assistant/usage?${searchOf(q)}`).then((d) => AssistantUsageViewSchema.parse(d)),
  assistantPersonas: (): Promise<AssistantPersonas> =>
    request("GET", "/api/creator/assistant/personas").then((d) => AssistantPersonasSchema.parse(d)),
  assistantCreatePersona: (body: AssistantPersonaSave): Promise<AssistantCustomPersona> =>
    request("POST", "/api/creator/assistant/personas", body).then((d) => AssistantCustomPersonaSchema.parse(d)),
  assistantUpdatePersona: (id: string, body: AssistantPersonaSave): Promise<AssistantCustomPersona> =>
    request("PATCH", `/api/creator/assistant/personas/${encodeURIComponent(id)}`, body).then((d) => AssistantCustomPersonaSchema.parse(d)),
  assistantDeletePersona: (id: string): Promise<{ ok: boolean }> =>
    request("DELETE", `/api/creator/assistant/personas/${encodeURIComponent(id)}`).then((d) => z.object({ ok: z.boolean() }).parse(d)),
  /** 试一句:按填的人设生成一句示例汇报(花一点点数) */
  assistantPreviewPersona: (body: CustomPersonaInput): Promise<AssistantPersonaPreview> =>
    request("POST", "/api/creator/assistant/personas/preview", body).then((d) => AssistantPersonaPreviewSchema.parse(d)),
  assistantCreateThread: (projectId: string | null): Promise<AssistantThread> =>
    request("POST", "/api/creator/assistant/threads", { projectId }).then((d) => AssistantThreadSchema.parse(d)),
  assistantThread: (id: string): Promise<AssistantThreadDetail> =>
    request("GET", `/api/creator/assistant/threads/${encodeURIComponent(id)}`).then((d) => AssistantThreadDetailSchema.parse(d)),
  assistantPatchThread: (id: string, patch: { title?: string; status?: "active" | "archived"; modelRoute?: "local" | "platform" | null }): Promise<AssistantThread> =>
    request("PATCH", `/api/creator/assistant/threads/${encodeURIComponent(id)}`, patch).then((d) => AssistantThreadSchema.parse(d)),
  /** 发起一轮:text 是这句话;不给 text 表示从上次中断处接着跑 */
  assistantCreateRun: (threadId: string, body: AssistantRunCreate): Promise<AssistantRun> =>
    request("POST", `/api/creator/assistant/threads/${encodeURIComponent(threadId)}/runs`, body).then((d) => AssistantRunSchema.parse(d)),
  assistantRun: (id: string): Promise<AssistantRun> =>
    request("GET", `/api/creator/assistant/runs/${encodeURIComponent(id)}`).then((d) => AssistantRunSchema.parse(d)),
  assistantCancelRun: (id: string): Promise<AssistantRun> =>
    request("POST", `/api/creator/assistant/runs/${encodeURIComponent(id)}/cancel`).then((d) => AssistantRunSchema.parse(d)),
  /** 确认一张确认卡:新开一轮去执行,返回这一轮(过程看它的事件流) */
  assistantConfirmAction: (threadId: string, callId: string, body: AssistantActionConfirm = {}): Promise<AssistantRun> =>
    request("POST", `/api/creator/assistant/threads/${encodeURIComponent(threadId)}/actions/${encodeURIComponent(callId)}/confirm`, body).then((d) => AssistantRunSchema.parse(d)),
  /** 取消一张确认卡(不执行) */
  assistantDeclineAction: (threadId: string, callId: string): Promise<AssistantActionState> =>
    request("POST", `/api/creator/assistant/threads/${encodeURIComponent(threadId)}/actions/${encodeURIComponent(callId)}/decline`).then((d) => AssistantActionStateSchema.parse(d)),
  /** 应用一批改动:有冲突或被拒绝的项时 applied=false、一项都不写,除非 skipConflicts */
  assistantApplyChangeset: (id: string, body: AssistantApply = {}): Promise<AssistantApplyResult> =>
    request("POST", `/api/creator/assistant/changesets/${encodeURIComponent(id)}/apply`, body).then((d) => AssistantApplyResultSchema.parse(d)),
  assistantDiscardChangeset: (id: string): Promise<AssistantChangeset> =>
    request("POST", `/api/creator/assistant/changesets/${encodeURIComponent(id)}/discard`).then((d) => AssistantChangesetSchema.parse(d)),
  /** 撤销一批改动:decisions 给之后被改过的项选还原或保留;还有没决定的项时 done=false */
  assistantUndoChangeset: (id: string, body: AssistantUndo = {}): Promise<AssistantUndoResult> =>
    request("POST", `/api/creator/assistant/changesets/${encodeURIComponent(id)}/undo`, body).then((d) => AssistantUndoResultSchema.parse(d)),
  /** 一轮的事件流(SSE):after 是最后收到的序号,断线重连时缺的补发;服务端在 end 之后关流 */
  assistantEvents: async function* (runId: string, after = 0, signal?: AbortSignal): AsyncGenerator<AssistantEvent> {
    const t = config.getToken?.();
    const res = await fetch(`${getApiConfig().baseUrl}/api/creator/assistant/runs/${encodeURIComponent(runId)}/events?${searchOf({ after })}`, {
      headers: { ...(t ? { authorization: `Bearer ${t}` } : {}), accept: "text/event-stream" },
      signal,
    });
    if (res.status === 401) config.onUnauthorized?.();
    if (!res.ok || !res.body) {
      const text = await res.text().catch(() => "");
      let message = `请求失败(${res.status})`;
      try {
        const body = JSON.parse(text) as { message?: unknown };
        if (typeof body.message === "string") message = body.message;
      } catch {
        // 非 JSON 响应体,用状态码
      }
      throw new ApiError(res.status, message);
    }
    const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
    let buf = "";
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      buf += value;
      let nl: number;
      while ((nl = buf.indexOf("\n")) >= 0) {
        const line = buf.slice(0, nl).trim();
        buf = buf.slice(nl + 1);
        if (!line.startsWith("data:")) continue;
        const payload = line.slice(5).trim();
        if (!payload) continue;
        const raw = JSON.parse(payload) as { type?: string };
        if (raw.type === "ping") continue;
        const parsed = AssistantEventSchema.safeParse(raw);
        if (parsed.success) yield parsed.data;
      }
    }
  },
  adminAssistantSettings: (): Promise<AssistantAdminSettings> =>
    request("GET", "/api/admin/assistant/settings").then((d) => AssistantAdminSettingsSchema.parse(d)),
  adminPatchAssistantSettings: (patch: AssistantSettingsPatch): Promise<AssistantAdminSettings> =>
    request("PATCH", "/api/admin/assistant/settings", patch).then((d) => AssistantAdminSettingsSchema.parse(d)),
  adminAssistantRuns: (q: AssistantAuditQuery): Promise<AssistantAuditPage> =>
    request("GET", `/api/admin/assistant/runs?${searchOf(q)}`).then((d) => AssistantAuditPageSchema.parse(d)),
  adminAssistantRun: (id: string): Promise<AssistantAuditRunDetail> =>
    request("GET", `/api/admin/assistant/runs/${encodeURIComponent(id)}`).then((d) => AssistantAuditRunDetailSchema.parse(d)),

  adminWikiQuestions: (q: WikiQuestionQuery): Promise<WikiQuestionPage> =>
    request("GET", `/api/admin/wiki/questions?${searchOf(q)}`).then((d) => WikiQuestionPageSchema.parse(d)),
  adminHandleWikiQuestion: (id: string, handled: boolean): Promise<WikiQuestion> =>
    request("PATCH", `/api/admin/wiki/questions/${encodeURIComponent(id)}`, { handled }).then((d) => WikiQuestionSchema.parse(d)),

  // ---------- 角色路径规则 ----------
  adminRoleRules: (key: string): Promise<RoleRulesView> =>
    request("GET", fillPath(roleRulesListEndpoint.path, { key })).then((d) =>
      RoleRulesViewSchema.parse(d),
    ),
  adminCreateRoleRule: (
    key: string,
    input: { pattern: string; method: string; effect: "allow" | "deny" },
  ): Promise<RoleRule> =>
    request("POST", fillPath(roleRuleCreateEndpoint.path, { key }), input).then(
      (d) => RoleRuleSchema.parse(d),
    ),
  adminUpdateRoleRule: (
    key: string,
    ruleId: string,
    input: { pattern: string; method: string; effect: "allow" | "deny" },
  ): Promise<RoleRule> =>
    request(
      "PUT",
      fillPath(roleRuleUpdateEndpoint.path, { key, ruleId }),
      input,
    ).then((d) => RoleRuleSchema.parse(d)),
  adminDeleteRoleRule: (key: string, ruleId: string): Promise<void> =>
    request(
      "DELETE",
      fillPath(roleRuleDeleteEndpoint.path, { key, ruleId }),
    ).then(() => undefined),
};

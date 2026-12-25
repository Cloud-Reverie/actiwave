import { useRef } from "react";
import {
  keepPreviousData,
  queryOptions,
  useMutation,
  useQuery,
  useQueryClient,
  type QueryClient,
} from "@tanstack/react-query";
import type { StorylineBackdrop } from "@actiwave/dsl";
import { ASSISTANT_OUTSIDE } from "./contract/assistant";
import { api } from "./client";
import type {
  UsageReportQuery, LedgerQuery, ReconcileInput, ChannelMonthInput, MyUsageQuery,
  PlanDetailQuery, PlanSave, PoolTypeInput, Initiator, GiftInput, CompensationInput, UserPlanInput, NewUserInput, PriceSettings, FuseInput,
  AdminCreateUserInput,
  AdminUpdateUserInput,
  BecomeCreatorInput,
  ChangePasswordInput,
  LoginInput,
  ProjectCreateInput, ProjectListQuery,
  ProjectUpdateInput,
  RegisterInput,
  UpdateMeInput,
  CodexEntityCreateInput,
  CodexEntityUpdateInput,
  CodexSlotSetInput,
  CodexEntityInfo,
  CodexGenerateInput,
  ImageModelsQuery,
  AssetFolderCreateInput,
  BoardBatchInput,
  AiChannelCreateInput,
  AiChannelUpdateInput,
  AiModelCreateInput,
  AiModelUpdateInput,
  AiModelCopyInput,
  AiSkillUpdateInput,
  AssistantPrefsPatch,
  CodexLinkPrefsPatch,
  CodexLinkStatus,
  AssistantSettingsPatch,
  AssistantAuditQuery,
  WikiQuestionQuery,
  AssistantChangeListQuery,
  AssistantPersonaSave,
  AssistantThreadListQuery,
  AssistantUsageQuery,
  WorkProgressMark,
} from "./contract";

export const meQueryKey = ["me"] as const;
/** 管理端用户域公共前缀:失效它即同时刷新列表与详情 */
export const adminUsersQueryRoot = ["admin", "users"] as const;

/** 当前登录用户;enabled 由应用按"是否有 token"控制,避免登出态 401 */
export function useMe(enabled = true) {
  return useQuery({
    queryKey: meQueryKey,
    queryFn: () => api.me(),
    enabled,
    retry: false,
    staleTime: 60_000,
  });
}

/**
 * 自查单条路径权限(ADR-012):页面守卫与菜单显隐共用,
 * 同 path+method 共享缓存,策略变更后至多 staleTime 内收敛。
 * keepPrevious:path 变了、新结果还没回来时先沿用上一条路径的结论(isPlaceholderData 为 true),
 * 页面守卫用它避免每切一次页面就把整个壳换成加载态(P-124)。
 */
export function useCan(path: string, enabled = true, options: { keepPrevious?: boolean } = {}) {
  return useQuery({
    queryKey: ["can", path],
    queryFn: () => api.can(path),
    enabled: enabled && path.length > 0,
    retry: false,
    staleTime: 60_000,
    ...(options.keepPrevious ? { placeholderData: keepPreviousData } : {}),
  });
}

export function useRegister() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: RegisterInput) => api.register(input),
    // 换了 token 必须同步换 me 缓存,否则账号页短时间内仍显示上一个用户
    onSuccess: (result) => qc.setQueryData(meQueryKey, result.user),
  });
}

export function useLogin() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: LoginInput) => api.login(input),
    onSuccess: (result) => qc.setQueryData(meQueryKey, result.user),
  });
}

/** Wiki 里会变的数字(价格、套餐、开通方式);signedIn 变了要重读,enabled = 已经知道登录了没有 */
export function useWikiFacts(signedIn: boolean, enabled = true) {
  return useQuery({ queryKey: ["wiki-facts", signedIn], queryFn: () => api.wikiFacts(), enabled, staleTime: 60_000 });
}

/** 「开始创作」的开通页:要不要邀请码 */
export function useCreatorJoin() {
  return useQuery({ queryKey: ["creator-join"], queryFn: () => api.creatorJoin(), staleTime: 60_000 });
}

/** 自助开通创作者,成功后更新 me 缓存 */
export function useBecomeCreator() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input?: BecomeCreatorInput) => api.becomeCreator(input),
    onSuccess: async (user) => {
      qc.setQueryData(meQueryKey, user);
      await qc.invalidateQueries({ queryKey: ["can"] }); // 角色变了,页面权限重新查
    },
  });
}

/** 改资料成功后直接更新 me 缓存,无需失效重取 */
export function useUpdateMe() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (patch: UpdateMeInput) => api.updateMe(patch),
    onSuccess: (user) => qc.setQueryData(meQueryKey, user),
  });
}

/** 自助改密(ADR-041):成功后更新 me 缓存(资料面无变化,仅保一致) */
export function useChangePassword() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: ChangePasswordInput) => api.changePassword(input),
    onSuccess: (user) => qc.setQueryData(meQueryKey, user),
  });
}

// ---------- 管理端(admin:user:manage) ----------

export function useAdminUsers(page: number, pageSize = 10) {
  return useQuery({
    queryKey: [...adminUsersQueryRoot, { page, pageSize }],
    queryFn: () => api.adminUsers({ page, pageSize }),
  });
}

export function useAdminUser(id: string) {
  return useQuery({
    queryKey: [...adminUsersQueryRoot, id],
    queryFn: () => api.adminUser(id),
    enabled: id.length > 0,
  });
}

function useInvalidateAdminUsers() {
  const qc = useQueryClient();
  return () => qc.invalidateQueries({ queryKey: adminUsersQueryRoot });
}

export function useAdminCreateUser() {
  const invalidate = useInvalidateAdminUsers();
  return useMutation({
    mutationFn: (input: AdminCreateUserInput) => api.adminCreateUser(input),
    onSuccess: invalidate,
  });
}

export function useAdminUpdateUser() {
  const invalidate = useInvalidateAdminUsers();
  return useMutation({
    mutationFn: ({ id, patch }: { id: string; patch: AdminUpdateUserInput }) =>
      api.adminUpdateUser(id, patch),
    onSuccess: invalidate,
  });
}

/** 解锁账号(ADR-041 防爆破配套) */
export function useAdminUnlockUser() {
  const invalidate = useInvalidateAdminUsers();
  return useMutation({
    mutationFn: (id: string) => api.adminUnlockUser(id),
    onSuccess: invalidate,
  });
}

export function useAdminDeleteUser() {
  const invalidate = useInvalidateAdminUsers();
  return useMutation({
    mutationFn: (id: string) => api.adminDeleteUser(id),
    onSuccess: invalidate,
  });
}

// ---------- 管理端角色(admin:role:manage) ----------

export const adminRolesQueryRoot = ["admin", "roles"] as const;

export function useAdminRoles() {
  return useQuery({
    queryKey: adminRolesQueryRoot,
    queryFn: () => api.adminRoles(),
  });
}

export function useAdminRole(key: string) {
  return useQuery({
    queryKey: [...adminRolesQueryRoot, key],
    queryFn: () => api.adminRole(key),
    enabled: key.length > 0,
  });
}

export function useAdminUpdateRole() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ key, ...patch }: { key: string } & { name?: string; inherits?: string[] }) =>
      api.adminUpdateRole(key, patch),
    onSuccess: () => qc.invalidateQueries({ queryKey: adminRolesQueryRoot }),
  });
}

export function useAdminCreateRole() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: { key: string; name: string; inherits?: string[] }) =>
      api.adminCreateRole(input),
    onSuccess: () => qc.invalidateQueries({ queryKey: adminRolesQueryRoot }),
  });
}

export function useAdminDeleteRole() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (key: string) => api.adminDeleteRole(key),
    onSuccess: () => qc.invalidateQueries({ queryKey: adminRolesQueryRoot }),
  });
}

// ---------- 角色路径规则 ----------

export function useAdminRoleRules(key: string) {
  return useQuery({
    queryKey: [...adminRolesQueryRoot, key, "rules"],
    queryFn: () => api.adminRoleRules(key),
    enabled: key.length > 0,
  });
}

export function useAdminCreateRoleRule() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ key, ...input }: { key: string; pattern: string; method: string; effect: "allow" | "deny" }) =>
      api.adminCreateRoleRule(key, input),
    onSuccess: () => qc.invalidateQueries({ queryKey: adminRolesQueryRoot }),
  });
}

export function useAdminUpdateRoleRule() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({
      key,
      ruleId,
      ...input
    }: { key: string; ruleId: string } & { pattern: string; method: string; effect: "allow" | "deny" }) =>
      api.adminUpdateRoleRule(key, ruleId, input),
    onSuccess: () => qc.invalidateQueries({ queryKey: adminRolesQueryRoot }),
  });
}

export function useAdminDeleteRoleRule() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ key, ruleId }: { key: string; ruleId: string }) =>
      api.adminDeleteRoleRule(key, ruleId),
    onSuccess: () => qc.invalidateQueries({ queryKey: adminRolesQueryRoot }),
  });
}

// ---------- 创作端 · 我的作品 ----------

export const creatorProjectsQueryRoot = ["creator", "projects"] as const;

export function useCreatorProjects(page: number, pageSize: number, filters:Pick<ProjectListQuery,"q"|"status"|"visibility"> = {}, options: { enabled?: boolean } = {}) {
  return useQuery({
    enabled: options.enabled ?? true,
    queryKey: [...creatorProjectsQueryRoot, "list", page, pageSize, filters],
    queryFn: () => api.creatorProjects({ page, pageSize, ...filters }),
  });
}

/**
 * 作品内各页首屏要等的查询(键 + 取数),hook 与预取共用一份,保证预取写进的正是页面要读的缓存。
 * 只放键与取数;enabled、轮询、聚焦重取等观察者选项留在各 hook 里。
 */
export const creatorProjectQueries = {
  project: (id: string) =>
    queryOptions({ queryKey: [...creatorProjectsQueryRoot, id], queryFn: () => api.creatorProject(id) }),
  overview: (id: string) =>
    queryOptions({ queryKey: [...creatorProjectsQueryRoot, id, "overview"], queryFn: () => api.creatorOverview(id) }),
  progress: (id: string) =>
    queryOptions({ queryKey: [...creatorProjectsQueryRoot, id, "progress"], queryFn: () => api.creatorWorkProgress(id) }),
  graph: (id: string, storyline?: string) =>
    queryOptions({
      queryKey: [...creatorProjectsQueryRoot, id, "graph", storyline ?? "main"],
      queryFn: () => api.creatorProjectGraph(id, storyline),
    }),
  storylines: (id: string) =>
    queryOptions({ queryKey: [...creatorProjectsQueryRoot, id, "storylines"], queryFn: () => api.creatorStorylines(id) }),
  variableUsage: (id: string) =>
    queryOptions({
      queryKey: [...creatorProjectsQueryRoot, id, "variable-usage"],
      queryFn: () => api.creatorVariableUsage(id),
    }),
  codex: (id: string) =>
    queryOptions({ queryKey: [...creatorProjectsQueryRoot, id, "codex"], queryFn: () => api.creatorCodexList(id) }),
  codexAppearances: (id: string) =>
    queryOptions({
      queryKey: [...creatorProjectsQueryRoot, id, "codex-appearances"],
      queryFn: () => api.creatorCodexAppearances(id),
    }),
  frameWall: (id: string) =>
    queryOptions({ queryKey: [...creatorProjectsQueryRoot, id, "frame-wall"], queryFn: () => api.creatorFrameWall(id) }),
};

/** 作品做到哪儿了(ADR-094):侧栏、概览、发布页共用一份缓存;有拍在出图、做视频时隔几秒刷新 */
export function useWorkProgress(id: string) {
  return useQuery({
    ...creatorProjectQueries.progress(id),
    enabled: id.length > 0,
    refetchInterval: (q) => (q.state.data?.shots.some((s) => s.beats.some((b) => b.busy)) ? 8000 : false),
  });
}

/** 跳过一步,或记下刚从头试玩过草稿 */
export function useMarkProgress(id: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: WorkProgressMark) => api.creatorMarkProgress(id, input),
    onSuccess: (data) => qc.setQueryData(creatorProjectQueries.progress(id).queryKey, data),
  });
}

/**
 * 这几拍要花多少点、分成哪几类(「约 57 点」和开始前的确认,ADR-094):拿批量生成的汇总来算,只看不受理;
 * 各拍的内容或设置变了会重新算。opts 是这一批临时换的额度池、出图模型。
 */
export function useBatchEstimate(
  projectId: string,
  kind: "frame" | "video",
  items: Array<{ shotId: string; beatId: string }>,
  opts: Pick<BoardBatchInput, "poolTypeId" | "frameModel"> = {},
) {
  const key = items.map((i) => `${i.shotId}/${i.beatId}`).join(" ");
  return useQuery({
    queryKey: [...creatorProjectsQueryRoot, projectId, "batch-estimate", kind, key, opts.poolTypeId ?? null, opts.frameModel ?? null],
    queryFn: async () => {
      const res = await api.creatorBoardBatch(projectId, { idempotencyKey: `estimate-${kind}`, kind, preview: true, items, ...opts });
      return res.status === "summary" ? res : null;
    },
    enabled: projectId.length > 0 && items.length > 0,
    placeholderData: keepPreviousData,
    refetchOnWindowFocus: false,
    staleTime: 30_000,
  });
}

export function useCreatorOverview(id:string) {
  return useQuery({ ...creatorProjectQueries.overview(id), enabled: Boolean(id) });
}

/** 作品详情:画布化后是编辑器(premise/style/variables 就地编辑),
 *  与 graph hook 同款关聚焦自动重取——后台 refetch 会静默覆盖未保存编辑。 */
export function useCreatorProject(id: string) {
  return useQuery({
    ...creatorProjectQueries.project(id),
    enabled: id.length > 0,
    refetchOnWindowFocus: false,
  });
}

/** 分支图画布数据(graph + 分镜轻表)。
 *  画布是编辑器:关掉聚焦自动重取,防止后台 refetch 后初始化 effect 静默覆盖
 *  未保存的编辑(要看最新数据刷新页面或点「放弃」)。 */
export function useCreatorProjectGraph(id: string, storyline?: string) {
  return useQuery({
    ...creatorProjectQueries.graph(id, storyline),
    enabled: id.length > 0,
    refetchOnWindowFocus: false,
  });
}

/** 剧情流列表 + 选角卡(ADR-028;编辑器防聚焦覆盖同 graph)。 */
export function useCreatorStorylines(id: string) {
  return useQuery({
    ...creatorProjectQueries.storylines(id),
    enabled: id.length > 0,
    refetchOnWindowFocus: false,
  });
}

/** 剧情流/选角卡变更后失效(新增线后 graph 首拉也要重来)。 */
function invalidateStorylines(qc: ReturnType<typeof useQueryClient>, id: string) {
  qc.invalidateQueries({ queryKey: [...creatorProjectsQueryRoot, id, "storylines"] });
  qc.invalidateQueries({ queryKey: [...creatorProjectsQueryRoot, id, "graph"] });
  qc.invalidateQueries({ queryKey: creatorProjectsQueryRoot });
}

export function useCreateStoryline(id: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: { title: string }) => api.creatorCreateStoryline(id, input),
    onSuccess: () => invalidateStorylines(qc, id),
  });
}

export function useRenameStoryline(id: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: { slug: string; title: string }) => api.creatorUpdateStoryline(id, input.slug, { title: input.title }),
    onSuccess: () => invalidateStorylines(qc, id),
  });
}

/** 设或清除剧情线画卷背景(ADR-063 C9) */
export function useStorylineBackdrop(id: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: { slug: string; backdrop: StorylineBackdrop | null }) => api.creatorUpdateStoryline(id, input.slug, { backdrop: input.backdrop }),
    onSuccess: () => invalidateStorylines(qc, id),
  });
}

export function useDeleteStoryline(id: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (slug: string) => api.creatorDeleteStoryline(id, slug),
    onSuccess: () => invalidateStorylines(qc, id),
  });
}

/** 保存选角卡(null 清除)。 */
export function useSaveSelection(id: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ selection, baseRevision }: { selection: Parameters<typeof api.creatorSaveSelection>[1]; baseRevision: number }) =>
      api.creatorSaveSelection(id, selection, baseRevision),
    onSuccess: () => invalidateStorylines(qc, id),
  });
}

/** 发布(成功后刷新项目详情/列表;错误 400 带 issues 文案)。 */
export function usePublishProject(id: string) {
  const qc = useQueryClient();
  const key = useRef<string | null>(null);
  return useMutation({
    mutationFn: (changelog?: string) => api.creatorPublish(id, key.current ??= crypto.randomUUID(), changelog),
    onSuccess: () => {
      key.current = null;
      qc.invalidateQueries({ queryKey: [...creatorProjectsQueryRoot, id] });
      qc.invalidateQueries({ queryKey: creatorProjectsQueryRoot });
    },
  });
}

/** 下线。 */
export function useOfflineProject(id: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: () => api.creatorOffline(id),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: [...creatorProjectsQueryRoot, id] });
      qc.invalidateQueries({ queryKey: creatorProjectsQueryRoot });
    },
  });
}

/** 我要改编:复制公开作品到我的作品库(成功返回新 projectId,由调用方跳转)。 */
export function useRemixWork() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ workId, sourceVersion }: { workId: string; sourceVersion: number }) => api.worksRemix(workId, sourceVersion),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: creatorProjectsQueryRoot });
      qc.invalidateQueries({ queryKey: ["works"] }); // 首页列表允许改编状态/新增改编品
    },
  });
}

/** 新手示例作品 */
const sampleKey = ["creator", "sample"];
export function useSampleWork(enabled = true) {
  return useQuery({ queryKey: sampleKey, queryFn: () => api.sampleWork(), enabled, staleTime: 60_000 });
}
/** 打开示例作品(没有自己的一份就复制一份) */
export function useOpenSampleWork() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: () => api.openSampleWork(),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: creatorProjectsQueryRoot });
      qc.invalidateQueries({ queryKey: sampleKey });
    },
  });
}
const adminSampleKey = ["admin", "sample"];
export function useAdminSampleWork() {
  return useQuery({ queryKey: adminSampleKey, queryFn: () => api.adminSampleWork() });
}
export function useAdminSetSampleWork() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (projectId: string | null) => api.adminSetSampleWork(projectId),
    onSuccess: (data) => {
      qc.setQueryData(adminSampleKey, data);
      qc.invalidateQueries({ queryKey: sampleKey });
    },
  });
}

// ---------- 导出 · 构建域(ADR-034) ----------

/** 发起导出(入队秒回;状态用 useProjectExports 轮询) */
export function useCreateProjectExport(id: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input?: { version?: number; target?: "macos-app" | "windows-app" }) =>
      api.projectExportCreate(id, input),
    onSuccess: () => qc.invalidateQueries({ queryKey: [...creatorProjectsQueryRoot, id, "exports"] }),
  });
}

/** 导出任务列表(新→旧):最新一条进行中时 3s 轮询,终态停止;轮询仅发生在挂载它的 UI 存续期间 */
export function useProjectExports(id: string, enabled = true) {
  return useQuery({
    queryKey: [...creatorProjectsQueryRoot, id, "exports"],
    queryFn: () => api.projectExportList(id),
    enabled: enabled && id.length > 0,
    // 任一平台有进行中任务就轮询(Mac / Windows 可并行导出)
    refetchInterval: (q) =>
      q.state.data?.items.some((j) => j.status === "pending" || j.status === "running") ? 3_000 : false,
    staleTime: 0,
  });
}

/** 变量引用计数(作品画布变量卡徽标;编辑器同款防聚焦覆盖)。 */
export function useCreatorVariableUsage(id: string) {
  return useQuery({
    ...creatorProjectQueries.variableUsage(id),
    enabled: id.length > 0,
    refetchOnWindowFocus: false,
  });
}

/** 设定集关系数据(人物与场景详情的出场 / 常同场;只读派生,不与编辑态冲突)。 */
export function useCreatorCodexAppearances(id: string) {
  return useQuery({
    ...creatorProjectQueries.codexAppearances(id),
    enabled: id.length > 0,
  });
}

/** 设定条目列表(关掉聚焦刷新,免得盖住正在改的字);有图在出的时候每 4 秒刷新一次。 */
export function useCreatorCodex(id: string) {
  return useQuery({
    ...creatorProjectQueries.codex(id),
    enabled: id.length > 0,
    refetchOnWindowFocus: false,
    refetchInterval: (query) => ((query.state.data?.entities ?? []).some((e) => e.drawing?.length) ? 4000 : false),
  });
}

/** 任务队列(跨项目):有进行中任务时 3s 自动轮询,空闲即停。 */
export function useCreatorTasks(limit = 50) {
  return useQuery({
    queryKey: ["creator", "tasks", limit],
    queryFn: () => api.creatorTasks(limit),
    refetchOnWindowFocus: false,
    refetchInterval: (query) => {
      const items = query.state.data?.items ?? [];
      return items.some((t) => t.status === "pending" || t.status === "running") ? 3000 : false;
    },
  });
}

/** 设定条目变了:列表、各张图的数据和「做到哪儿了」(侧栏的几比几)一起刷新 */
function refreshCodex(qc: QueryClient, projectId: string) {
  void qc.invalidateQueries({ queryKey: creatorProjectQueries.progress(projectId).queryKey });
  return qc.invalidateQueries({ queryKey: creatorProjectQueries.codex(projectId).queryKey });
}

/** 新建一个设定条目。 */
export function useCreatorCodexCreate() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, ...input }: { id: string } & CodexEntityCreateInput) => api.creatorCodexCreate(id, input),
    onSuccess: (_d, v) => refreshCodex(qc, v.id),
  });
}

/** 复制一个设定条目(图和设定都带上)。 */
export function useCreatorCodexCopy() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, slug }: { id: string; slug: string }) => api.creatorCodexCopy(id, slug),
    onSuccess: (_d, v) => refreshCodex(qc, v.id),
  });
}

/** 删除一个设定条目;还有地方用着它时报错并说明在哪。 */
export function useCreatorCodexDelete() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, slug }: { id: string; slug: string }) => api.creatorCodexDelete(id, slug),
    onSuccess: (_d, v) => refreshCodex(qc, v.id),
  });
}

/** 保存、换图之后先把返回的那一条放进列表(版本号马上是新的,接着改不会冲突),再在后台刷新 */
function useCodexSaved() {
  const qc = useQueryClient();
  return (projectId: string, entity: CodexEntityInfo) => {
    qc.setQueryData<{ entities: CodexEntityInfo[] }>(creatorProjectQueries.codex(projectId).queryKey, (old) => old && ({
      ...old, entities: old.entities.map((e) => (e.slug === entity.slug && e.revision <= entity.revision ? { ...entity, drawing: e.drawing } : e)),
    }));
    return refreshCodex(qc, projectId);
  };
}

/** 改一个设定条目(只传要改的字段;出图设置也走这里)。 */
export function useCreatorCodexUpdate() {
  const saved = useCodexSaved();
  return useMutation({
    mutationFn: ({ id, slug, ...input }: { id: string; slug: string } & CodexEntityUpdateInput) =>
      api.creatorCodexUpdate(id, slug, input),
    onSuccess: (entity, v) => { void saved(v.id, entity); },
  });
}

/** 换一格的图(定妆照、其他角度、定场图…),当场生效。 */
export function useCreatorCodexSetSlot() {
  const saved = useCodexSaved();
  return useMutation({
    mutationFn: ({ id, slug, ...input }: { id: string; slug: string } & CodexSlotSetInput) =>
      api.creatorCodexSetSlot(id, slug, input),
    onSuccess: (entity, v) => { void saved(v.id, entity); },
  });
}

/** 一个设定条目的各张图(ADR-098):出图设置、各轮候选、哪些分镜照着它画;有候选在出图时每 4 秒刷新 */
export function useCreatorCodexImages(projectId: string, slug: string, enabled = true) {
  return useQuery({
    queryKey: [...creatorProjectsQueryRoot, projectId, "codex", slug, "images"],
    queryFn: () => api.creatorCodexImages(projectId, slug),
    enabled: enabled && slug.length > 0,
    refetchOnWindowFocus: false,
    refetchInterval: (query) => {
      const slots = query.state.data?.slots ?? [];
      return slots.some((s) => s.rounds.some((r) => r.candidates.some((c) => c.status === "pending" || c.status === "generating"))) ? 4000 : false;
    },
  });
}

/** 给设定条目出图:preview 只给汇总;受理后刷新设定集和任务队列 */
export function useCreatorCodexGenerate(projectId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: CodexGenerateInput) => api.creatorCodexGenerate(projectId, input),
    onSuccess: (res) => {
      if (res.status !== "accepted") return;
      void refreshCodex(qc, projectId);
      void qc.invalidateQueries({ queryKey: ["creator", "tasks"] });
      void qc.invalidateQueries({ queryKey: ["creator", "credits"] });
    },
  });
}

/** 出这几张约多少点、哪几张现在出不了(按各格自己的出图设置;存了新设置会跟着重算) */
export function useCreatorCodexEstimate(projectId: string, items: CodexGenerateInput["items"], opts: Pick<CodexGenerateInput, "modelKey" | "count" | "poolTypeId"> = {}, enabled = true) {
  return useQuery({
    queryKey: [...creatorProjectQueries.codex(projectId).queryKey, "estimate", items, opts],
    queryFn: async () => {
      const res = await api.creatorCodexGenerate(projectId, { idempotencyKey: "estimate", items, preview: true, ...opts });
      if (res.status !== "summary") throw new Error("没有拿到汇总");
      return res;
    },
    enabled: enabled && items.length > 0,
    placeholderData: keepPreviousData,
    refetchOnWindowFocus: false,
  });
}

// ---------- 资产库(ADR-025) ----------

/** 画面与视频数据:有进行中的任务时 5s 刷新一次,全部终态后停止 */
/** 这一镜各个 AI 图片节点出过的各轮候选(第 2A 期);有候选在生成时每 4 秒刷新 */
export function useCreatorNodeRounds(projectId: string, slug: string, enabled = true) {
  return useQuery({
    queryKey: [...creatorProjectsQueryRoot, projectId, "node-rounds", slug],
    queryFn: () => api.creatorNodeRounds(projectId, slug),
    enabled: enabled && projectId.length > 0 && slug.length > 0,
    refetchOnWindowFocus: false,
    refetchInterval: (q) => {
      const busy = (q.state.data?.nodes ?? []).some((n) =>
        n.rounds.some((r) => r.candidates.some((c) => c.status === "pending" || c.status === "generating")),
      );
      return busy ? 4000 : false;
    },
  });
}

export function useCreatorFrameWall(projectId: string) {
  return useQuery({
    ...creatorProjectQueries.frameWall(projectId),
    enabled: projectId.length > 0,
    refetchOnWindowFocus: false,
    refetchInterval: (q) => {
      const items = q.state.data?.items ?? [];
      const busy = items.some((i) =>
        [i.video?.status, ...i.candidates.map((c) => c.status)].some((st) => st === "pending" || st === "generating") ||
        // 图刚出好、首帧口还没跟上(先出好的那张由平台自动用上,ADR-094):再拉一次就有
        (i.first.kind === "ai" && !i.first.picked && i.candidates.some((c) => c.status === "ready")),
      );
      return busy ? 5000 : false;
    },
  });
}

/**
 * 批量出首帧或生成视频(第 2A 期):preview 时只给汇总;受理后刷新画面与视频、任务队列和作品(批量可能新建了节点、记了选择)
 */
export function useCreatorBoardBatch(projectId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: BoardBatchInput) => api.creatorBoardBatch(projectId, input),
    onSuccess: (res) => {
      if (res.status !== "accepted") return;
      void qc.invalidateQueries({ queryKey: [...creatorProjectsQueryRoot, projectId] });
      void qc.invalidateQueries({ queryKey: ["creator", "tasks"] });
    },
  });
}

/** 资产状态轮询(视频/首帧图共用):assetId 为 null 时不查询;进行中 3s 一次,终态停止 */
export function useCreatorAssetWatch(projectId: string, assetId: string | null) {
  return useQuery({
    queryKey: [...creatorProjectsQueryRoot, projectId, "assets", "watch", assetId],
    queryFn: () => api.creatorGetAsset(projectId, assetId!),
    enabled: projectId.length > 0 && assetId !== null,
    refetchInterval: (q) => {
      const st = q.state.data?.status;
      return st === "pending" || st === "generating" ? 3_000 : false;
    },
    refetchIntervalInBackground: true,
    staleTime: 0,
  });
}

/** 目录内容(folderId 缺省=项目根;目录移动/重命名后置,无需跨目录失效) */
export function useCreatorAssetLibrary(projectId: string, folderId: string | null) {
  return useQuery({
    queryKey: [...creatorProjectsQueryRoot, projectId, "assets", folderId ?? "root"],
    queryFn: () => api.creatorAssetLibrary(projectId, folderId ?? undefined),
    enabled: projectId.length > 0,
    refetchOnWindowFocus: false,
  });
}

/** 全项目可引用文件扁平列表(实体卡选图浮层;上传/AI 变动后失效) */
export function useCreatorAssetFiles(projectId: string, kind: "image" | "video" | "audio" | "other" = "image") {
  return useQuery({
    queryKey: [...creatorProjectsQueryRoot, projectId, "asset-files", kind],
    queryFn: () => api.creatorAssetFiles(projectId, kind),
    enabled: projectId.length > 0,
    refetchOnWindowFocus: false,
  });
}

export function useCreatorAssetFolderCreate() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, ...input }: { id: string } & AssetFolderCreateInput) =>
      api.creatorAssetFolderCreate(id, input),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["creator", "projects"] }),
  });
}

export function useCreatorAssetFolderDelete() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, folderId }: { id: string; folderId: string }) =>
      api.creatorAssetFolderDelete(id, folderId),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["creator", "projects"] }),
  });
}

/** 上传后:目录内容 + 选图浮层列表 + 任务页(上传资产同库混排)都失效 */
export function useCreatorAssetUpload() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, files, folderId, onProgress }: { id: string; files: File[]; folderId?: string; onProgress?: (fraction: number) => void }) =>
      api.creatorUploadAssets(id, files, folderId, onProgress),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["creator", "projects"] }),
  });
}

/** 删除资产后同上全失效(任务页列表含上传行) */
export function useCreatorAssetDelete() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, assetId }: { id: string; assetId: string }) =>
      api.creatorDeleteAsset(id, assetId),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["creator", "projects"] }),
  });
}

export function useCreatorCreateProject() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: ProjectCreateInput) => api.creatorCreateProject(input),
    onSuccess: () => qc.invalidateQueries({ queryKey: creatorProjectsQueryRoot }),
  });
}

export function useCreatorUpdateProject() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, ...patch }: { id: string } & ProjectUpdateInput) =>
      api.creatorUpdateProject(id, patch),
    onSuccess: () => qc.invalidateQueries({ queryKey: creatorProjectsQueryRoot }),
  });
}

export function useCreatorDeleteProject() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => api.creatorDeleteProject(id),
    onSuccess: () => qc.invalidateQueries({ queryKey: creatorProjectsQueryRoot }),
  });
}

// ---------- LLM 管理面(ADR-019;全部关闭窗口聚焦重取,编辑器型页面) ----------

const llmQueryRoot = ["admin", "llm"];

/** 渠道(ADR-082):健康状态会变,30 秒刷一次 */
export function useAdminAiChannels() {
  return useQuery({
    queryKey: [...llmQueryRoot, "channels"],
    queryFn: () => api.adminAiChannels(),
    refetchInterval: 30_000,
    refetchOnWindowFocus: false,
  });
}
export function useAdminAiModels() {
  return useQuery({
    queryKey: [...llmQueryRoot, "models"],
    queryFn: () => api.adminAiModels(),
    refetchOnWindowFocus: false,
  });
}
/** 模型的售价版本(ADR-085) */
export function useAdminAiModelPrices(key: string | null) {
  return useQuery({
    queryKey: [...llmQueryRoot, "model-prices", key],
    queryFn: () => api.adminAiModelPrices(key!),
    enabled: !!key,
    refetchOnWindowFocus: false,
  });
}
/** 技能(ADR-083):模型的可用状态会变,30 秒刷一次 */
export function useAdminAiSkills() {
  return useQuery({
    queryKey: [...llmQueryRoot, "skills"],
    queryFn: () => api.adminAiSkills(),
    refetchInterval: 30_000,
    refetchOnWindowFocus: false,
  });
}


// ---------- 服务监控(ADR-036):1 分钟自动刷新,后台标签页也刷 ----------

const monitorQueryRoot = ["admin", "monitor"];

export function useAdminMonitorServices() {
  return useQuery({
    queryKey: [...monitorQueryRoot, "services"],
    queryFn: () => api.adminMonitorServices(),
    refetchInterval: 60_000,
    refetchIntervalInBackground: true,
    refetchOnWindowFocus: false,
  });
}

function useInvalidateLlm() {
  const qc = useQueryClient();
  return () => qc.invalidateQueries({ queryKey: llmQueryRoot });
}

export function useAdminAiCreateChannel() {
  const invalidate = useInvalidateLlm();
  return useMutation({ mutationFn: (input: AiChannelCreateInput) => api.adminAiCreateChannel(input), onSuccess: invalidate });
}
export function useAdminAiUpdateChannel() {
  const invalidate = useInvalidateLlm();
  return useMutation({ mutationFn: (v: { id: string; input: AiChannelUpdateInput }) => api.adminAiUpdateChannel(v.id, v.input), onSuccess: invalidate });
}
export function useAdminAiTestChannel() {
  const invalidate = useInvalidateLlm();
  return useMutation({ mutationFn: (id: string) => api.adminAiTestChannel(id), onSuccess: invalidate });
}
export function useAdminAiDeleteChannel() {
  const invalidate = useInvalidateLlm();
  return useMutation({ mutationFn: (id: string) => api.adminAiDeleteChannel(id), onSuccess: invalidate });
}
export function useAdminAiCreateModel() {
  const invalidate = useInvalidateLlm();
  return useMutation({ mutationFn: (input: AiModelCreateInput) => api.adminAiCreateModel(input), onSuccess: invalidate });
}
export function useAdminAiUpdateModel() {
  const invalidate = useInvalidateLlm();
  return useMutation({ mutationFn: (v: { key: string; input: AiModelUpdateInput }) => api.adminAiUpdateModel(v.key, v.input), onSuccess: invalidate });
}
export function useAdminAiCopyModel() {
  const invalidate = useInvalidateLlm();
  return useMutation({ mutationFn: (v: { key: string; input: AiModelCopyInput }) => api.adminAiCopyModel(v.key, v.input), onSuccess: invalidate });
}
export function useAdminAiDeleteModel() {
  const invalidate = useInvalidateLlm();
  return useMutation({ mutationFn: (key: string) => api.adminAiDeleteModel(key), onSuccess: invalidate });
}
export function useAdminAiUpdateSkill() {
  const invalidate = useInvalidateLlm();
  return useMutation({ mutationFn: (v: { skill: string; input: AiSkillUpdateInput }) => api.adminAiUpdateSkill(v.skill, v.input), onSuccess: invalidate });
}

/** 生成区可选的视频模型(ADR-078);模型配置很少变,缓存 5 分钟 */
export function useCreatorVideoModels() { return useQuery({ queryKey: ['creator', 'video-models'], queryFn: () => api.creatorVideoModels(), staleTime: 5 * 60_000 }); }
/** 可选的出图模型:缺省给 AI 图片节点;type 给某类设定条目的图(ADR-098) */
export function useCreatorImageModels(type?: ImageModelsQuery["type"], enabled = true) { return useQuery({ queryKey: ['creator', 'image-models', type ?? 'node'], queryFn: () => api.creatorImageModels(type), staleTime: 5 * 60_000, enabled }); }
/** 写提示词可选的文本模型(第 2B 期) */
export function useCreatorTextModels() { return useQuery({ queryKey: ['creator', 'text-models'], queryFn: () => api.creatorTextModels(), staleTime: 5 * 60_000 }); }
// ---------- 接入我的 Codex(ADR-092) ----------
const codexLinkStatusKey = ['creator', 'codex-link', 'status'] as const;
/** 自带模型:能不能用、连着的电脑、两个开关。pollMs 给了就定时刷新(连接弹层等电脑连上、页面看在线状态) */
export function useCodexLinkStatus(opts: { enabled?: boolean; pollMs?: number } = {}) {
  return useQuery({ queryKey: codexLinkStatusKey, queryFn: () => api.codexLinkStatus(), enabled: opts.enabled ?? true, staleTime: 30_000,
    ...(opts.pollMs ? { refetchInterval: opts.pollMs } : {}) });
}
/** 电脑连上、断开、设置改了以后:状态和写提示词的模型选项(「我的 Codex（本机）」那一项)都要重读 */
function useInvalidateCodexLink() {
  const qc = useQueryClient();
  return () => {
    void qc.invalidateQueries({ queryKey: [...codexLinkStatusKey] });
    void qc.invalidateQueries({ queryKey: ['creator', 'text-models'] });
  };
}
/** 本月交给电脑的任务和最近的任务(自带模型页右侧) */
export function useCodexLinkActivity(enabled = true) {
  return useQuery({ queryKey: ['creator', 'codex-link', 'activity'], queryFn: () => api.codexLinkActivity(), enabled, refetchInterval: 30_000 });
}
export function useCodexLinkConnect() {
  return useMutation({ mutationFn: () => api.codexLinkConnect() });
}
export function useCodexLinkDisconnect() {
  const invalidate = useInvalidateCodexLink();
  return useMutation({ mutationFn: () => api.codexLinkDisconnect(), onSuccess: invalidate });
}
/** 改设置:先把状态里的设置换成改后的(开关和下拉立即变),失败时换回去 */
export function useCodexLinkSavePrefs() {
  const qc = useQueryClient();
  const invalidate = useInvalidateCodexLink();
  return useMutation({
    mutationFn: (patch: CodexLinkPrefsPatch) => api.codexLinkSavePrefs(patch),
    onMutate: (patch) => {
      const before = qc.getQueryData<CodexLinkStatus>(codexLinkStatusKey);
      if (before) qc.setQueryData<CodexLinkStatus>(codexLinkStatusKey, { ...before, prefs: { ...before.prefs, ...patch } });
      return { before };
    },
    onError: (_e, _patch, ctx) => { if (ctx?.before) qc.setQueryData(codexLinkStatusKey, ctx.before); },
    onSettled: invalidate,
  });
}

/** 我的点数(顶栏胶囊、「我的额度」、生成前选额度池;ADR-085) */
export function useCreatorCredits() { return useQuery({ queryKey: ['creator', 'credits'], queryFn: () => api.creatorCredits(), refetchInterval: 30_000 }); }

// ---------- 套餐与额度池(ADR-085) ----------
const creditsQueryRoot = ['admin', 'credits'] as const;
function useCreditsMutation<V, R>(fn: (v: V) => Promise<R>) {
  const qc = useQueryClient();
  return useMutation({ mutationFn: fn, onSuccess: () => { void qc.invalidateQueries({ queryKey: [...creditsQueryRoot] }); void qc.invalidateQueries({ queryKey: [...llmQueryRoot] }); } });
}
export function useAdminPlans() { return useQuery({ queryKey: [...creditsQueryRoot, 'plans'], queryFn: () => api.adminPlans(), refetchOnWindowFocus: false }); }
export function useAdminPlan(id: string, q: PlanDetailQuery = {}) {
  return useQuery({ queryKey: [...creditsQueryRoot, 'plan', id, q], queryFn: () => api.adminPlan(id, q), placeholderData: keepPreviousData, refetchOnWindowFocus: false });
}
export function useAdminCreatePlan() { return useCreditsMutation((v: PlanSave) => api.adminCreatePlan(v)); }
export function useAdminSavePlan() { return useCreditsMutation((v: { id: string; input: PlanSave }) => api.adminSavePlan(v.id, v.input)); }
export function useAdminArchivePlan() { return useCreditsMutation((v: { id: string; restore?: boolean }) => api.adminArchivePlan(v.id, v.restore)); }
export function useAdminPoolTypes() { return useQuery({ queryKey: [...creditsQueryRoot, 'pool-types'], queryFn: () => api.adminPoolTypes(), refetchOnWindowFocus: false }); }
export function useAdminSavePoolType() {
  return useCreditsMutation((v: { id?: string; input: PoolTypeInput }) => v.id ? api.adminUpdatePoolType(v.id, v.input).then(() => ({ id: v.id! })) : api.adminCreatePoolType(v.input));
}
export function useAdminArchivePoolType() { return useCreditsMutation((v: { id: string; restore?: boolean }) => api.adminArchivePoolType(v.id, v.restore)); }
export function useAdminSetPickOrder() { return useCreditsMutation((v: { initiator: Initiator; poolTypeIds: string[] }) => api.adminSetPickOrder(v.initiator, { poolTypeIds: v.poolTypeIds })); }
export function useAdminGifts() { return useQuery({ queryKey: [...creditsQueryRoot, 'gifts'], queryFn: () => api.adminGifts(), refetchOnWindowFocus: false }); }
export function useAdminSendGift() { return useCreditsMutation((v: GiftInput) => api.adminSendGift(v)); }
export function useAdminRevokeGift() { return useCreditsMutation((v: { changeId: string; reason: string }) => api.adminRevokeGift(v.changeId, v.reason)); }
export function useAdminUserCredits(id: string | null) {
  return useQuery({ queryKey: [...creditsQueryRoot, 'user', id], queryFn: () => api.adminUserCredits(id!), enabled: !!id, refetchOnWindowFocus: false });
}
export function useAdminCompensate() { return useCreditsMutation((v: { userId: string; input: CompensationInput }) => api.adminCompensate(v.userId, v.input)); }
export function useAdminSetUserPlan() { return useCreditsMutation((v: UserPlanInput) => api.adminSetUserPlan(v)); }
export function useAdminNewUser() { return useQuery({ queryKey: [...creditsQueryRoot, 'new-user'], queryFn: () => api.adminNewUser(), refetchOnWindowFocus: false }); }
export function useAdminSetNewUser() { return useCreditsMutation((v: NewUserInput) => api.adminSetNewUser(v)); }
export function useAdminPriceSettings() { return useQuery({ queryKey: [...creditsQueryRoot, 'price-settings'], queryFn: () => api.adminPriceSettings(), refetchOnWindowFocus: false }); }
export function useAdminSetPriceSettings() { return useCreditsMutation((v: PriceSettings) => api.adminSetPriceSettings(v)); }
export function useAdminFuse() { return useQuery({ queryKey: [...creditsQueryRoot, 'fuse'], queryFn: () => api.adminFuse(), refetchInterval: 30_000, refetchOnWindowFocus: false }); }
export function useAdminSetFuse() { return useCreditsMutation((v: FuseInput) => api.adminSetFuse(v)); }

// ---------- 用量与对账(ADR-084) ----------
const usageQueryRoot = ['admin', 'usage'] as const;
export function useAdminUsageOverview() { return useQuery({ queryKey: [...usageQueryRoot, 'overview'], queryFn: () => api.adminUsageOverview(), refetchInterval: 60_000, refetchOnWindowFocus: false }); }
export function useAdminUsageReport(q: UsageReportQuery) { return useQuery({ queryKey: [...usageQueryRoot, 'report', q], queryFn: () => api.adminUsageReport(q), placeholderData: keepPreviousData, refetchOnWindowFocus: false }); }
export function useAdminLedger(q: LedgerQuery) { return useQuery({ queryKey: [...usageQueryRoot, 'ledger', q], queryFn: () => api.adminLedger(q), placeholderData: keepPreviousData, refetchOnWindowFocus: false }); }
export function useAdminLedgerDetail(id: string | null) { return useQuery({ queryKey: [...usageQueryRoot, 'ledger-detail', id], queryFn: () => api.adminLedgerDetail(id!), enabled: !!id }); }
export function useAdminPendingCalls() { return useQuery({ queryKey: [...usageQueryRoot, 'pending'], queryFn: () => api.adminPendingCalls(), refetchInterval: 30_000 }); }
export function useAdminReconcile() {
  const qc = useQueryClient();
  return useMutation({ mutationFn: (v: { callId: string; input: ReconcileInput }) => api.adminReconcile(v.callId, v.input),
    onSuccess: () => qc.invalidateQueries({ queryKey: [...usageQueryRoot] }) });
}
/** 模型编辑页「对照渠道账单」:点了才读 */
export function useAdminModelBill(key: string | null, month: string) {
  return useQuery({ queryKey: [...usageQueryRoot, 'model-bill', key, month], queryFn: () => api.adminModelBill(key!, month), enabled: !!key, refetchOnWindowFocus: false });
}
export function useAdminChannelBills(month: string) { return useQuery({ queryKey: [...usageQueryRoot, 'bills', month], queryFn: () => api.adminChannelBills(month), refetchOnWindowFocus: false }); }
export function useAdminSetChannelMonth() {
  const qc = useQueryClient();
  return useMutation({ mutationFn: (v: { channelId: string; month: string; input: ChannelMonthInput }) => api.adminSetChannelMonth(v.channelId, v.month, v.input),
    onSuccess: () => qc.invalidateQueries({ queryKey: [...usageQueryRoot, 'bills'] }) });
}
export function useAdminRefreshBills() {
  const qc = useQueryClient();
  return useMutation({ mutationFn: () => api.adminRefreshBills(), onSuccess: () => qc.invalidateQueries({ queryKey: [...usageQueryRoot, 'bills'] }) });
}
/** 创作端:我的用量明细、作品的 AI 花费 */
export function useCreatorUsage(q: MyUsageQuery) { return useQuery({ queryKey: ['creator', 'usage', q], queryFn: () => api.creatorUsage(q), placeholderData: keepPreviousData, refetchInterval: 30_000 }); }
export function useCreatorWorkSpend(projectId: string, days = 0) { return useQuery({ queryKey: ['creator', 'work-spend', projectId, days], queryFn: () => api.creatorWorkSpend(projectId, days), placeholderData: keepPreviousData }); }

// ---------- 管理端 · 举报处理(ADR-049) ----------
const reportsQueryRoot = ["admin", "reports"];

export function useAdminReports(status?: "open" | "dismissed" | "actioned") {
  return useQuery({
    queryKey: [...reportsQueryRoot, status ?? "all"],
    queryFn: () => api.adminReports(status),
  });
}

export function useHandleReport() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, action, note }: { id: string; action: "dismiss" | "takedown"; note?: string }) =>
      api.adminReportHandle(id, { action, ...(note ? { note } : {}) }),
    onSuccess: () => qc.invalidateQueries({ queryKey: reportsQueryRoot }),
  });
}

export function useReleaseTakedown() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (projectId: string) => api.adminTakedownRelease(projectId),
    onSuccess: () => qc.invalidateQueries({ queryKey: reportsQueryRoot }),
  });
}

// ---------- AI 小秘书(ADR-086) ----------
export const assistantQueryRoot = ["creator", "assistant"] as const;
/** 对话列表(面板的历史按作品,小秘书区跨作品);改了对话就把各种列表都重新取 */
export const assistantThreadsRoot = [...assistantQueryRoot, "threads"] as const;
export const assistantThreadsKey = (q: AssistantThreadListQuery) => [...assistantThreadsRoot, q] as const;
const assistantChangesRoot = [...assistantQueryRoot, "changes"] as const;
const assistantMemosRoot = [...assistantQueryRoot, "memos"] as const;
const assistantPersonasKey = [...assistantQueryRoot, "personas"] as const;
const assistantStatusKey = [...assistantQueryRoot, "status"] as const;
export const assistantThreadKey = (id: string) => [...assistantQueryRoot, "thread", id] as const;

/** 小秘书能不能用、我的人设和默认模式(入口按 enabled 决定是否显示) */
export function useAssistantStatus(enabled = true) {
  return useQuery({ queryKey: assistantStatusKey, queryFn: () => api.assistantStatus(), enabled, staleTime: 60_000 });
}
export function useAssistantPatchPrefs() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (patch: AssistantPrefsPatch) => api.assistantPatchPrefs(patch),
    onSuccess: (status) => {
      qc.setQueryData(assistantStatusKey, status);
      void qc.invalidateQueries({ queryKey: assistantPersonasKey });
    },
  });
}
/** 面板里的对话(进行中的):这部作品的;null = 不在作品里的 */
export function useAssistantThreads(projectId: string | null) {
  const q = { projectId: projectId ?? ASSISTANT_OUTSIDE };
  return useQuery({ queryKey: assistantThreadsKey(q), queryFn: () => api.assistantThreads(q) });
}
/** 小秘书区:跨作品的对话列表 */
export function useAssistantThreadList(q: AssistantThreadListQuery, enabled = true) {
  return useQuery({ queryKey: assistantThreadsKey(q), queryFn: () => api.assistantThreads(q), enabled, placeholderData: keepPreviousData });
}
/** 小秘书区:改动记录 */
export function useAssistantChanges(q: AssistantChangeListQuery, enabled = true) {
  return useQuery({ queryKey: [...assistantChangesRoot, q], queryFn: () => api.assistantChanges(q), enabled, placeholderData: keepPreviousData });
}
/** 小秘书区:用量 */
export function useAssistantUsage(q: AssistantUsageQuery, enabled = true) {
  return useQuery({ queryKey: [...assistantQueryRoot, "usage", q], queryFn: () => api.assistantUsage(q), enabled, placeholderData: keepPreviousData });
}
/** 各作品的创作备忘(小秘书区) */
export function useAssistantMemos(enabled = true) {
  return useQuery({ queryKey: assistantMemosRoot, queryFn: () => api.assistantMemos(), enabled });
}
/** 一部作品的创作备忘(面板) */
export function useAssistantMemo(projectId: string | null) {
  return useQuery({ queryKey: [...assistantMemosRoot, projectId ?? ""], queryFn: () => api.assistantMemo(projectId!), enabled: !!projectId });
}
export function useAssistantPutMemo() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (v: { projectId: string; memo: string }) => api.assistantPutMemo(v.projectId, v.memo),
    onSuccess: (view) => {
      qc.setQueryData([...assistantMemosRoot, view.project.id], view);
      void qc.invalidateQueries({ queryKey: assistantMemosRoot, exact: true });
    },
  });
}
/** 人设:预置的、自定义的、名额和做事侧重 */
export function useAssistantPersonas(enabled = true) {
  return useQuery({ queryKey: assistantPersonasKey, queryFn: () => api.assistantPersonas(), enabled });
}
function refreshPersonas(qc: ReturnType<typeof useQueryClient>) {
  void qc.invalidateQueries({ queryKey: assistantPersonasKey });
  void qc.invalidateQueries({ queryKey: assistantStatusKey });
}
export function useAssistantSavePersona() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (v: { id: string | null; body: AssistantPersonaSave }) => (v.id ? api.assistantUpdatePersona(v.id, v.body) : api.assistantCreatePersona(v.body)),
    onSuccess: () => refreshPersonas(qc),
  });
}
export function useAssistantDeletePersona() {
  const qc = useQueryClient();
  return useMutation({ mutationFn: (id: string) => api.assistantDeletePersona(id), onSuccess: () => refreshPersonas(qc) });
}
export function useAssistantPreviewPersona() {
  return useMutation({ mutationFn: (body: Parameters<typeof api.assistantPreviewPersona>[0]) => api.assistantPreviewPersona(body) });
}
export function useAssistantThread(id: string | null) {
  return useQuery({ queryKey: assistantThreadKey(id ?? ""), queryFn: () => api.assistantThread(id!), enabled: !!id });
}
export function useAssistantCreateThread() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (projectId: string | null) => api.assistantCreateThread(projectId),
    onSuccess: () => qc.invalidateQueries({ queryKey: assistantThreadsRoot }),
  });
}
export function useAssistantPatchThread() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (v: { id: string; patch: { title?: string; status?: "active" | "archived"; modelRoute?: "local" | "platform" | null } }) => api.assistantPatchThread(v.id, v.patch),
    onSuccess: (thread) => {
      void qc.invalidateQueries({ queryKey: assistantThreadsRoot });
      void qc.invalidateQueries({ queryKey: assistantThreadKey(thread.id) });
    },
  });
}

/** 应用、撤销改动之后:对话详情(卡片状态)和这部作品的各项数据都重新取 */
function refreshAfterChangeset(qc: ReturnType<typeof useQueryClient>, v: { threadId: string; projectId: string }) {
  void qc.invalidateQueries({ queryKey: assistantThreadKey(v.threadId) });
  void qc.invalidateQueries({ queryKey: assistantChangesRoot });
  void qc.invalidateQueries({ queryKey: [...creatorProjectsQueryRoot, v.projectId] });
}
export function useAssistantApplyChangeset() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (v: { id: string; threadId: string; projectId: string; skipConflicts?: boolean }) =>
      api.assistantApplyChangeset(v.id, v.skipConflicts ? { skipConflicts: true } : {}),
    onSettled: (_data, _err, v) => refreshAfterChangeset(qc, v),
  });
}
export function useAssistantDiscardChangeset() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (v: { id: string; threadId: string }) => api.assistantDiscardChangeset(v.id),
    onSettled: (_data, _err, v) => {
      void qc.invalidateQueries({ queryKey: assistantThreadKey(v.threadId) });
      void qc.invalidateQueries({ queryKey: assistantChangesRoot });
    },
  });
}
export function useAssistantUndoChangeset() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (v: { id: string; threadId: string; projectId: string; decisions?: Record<string, "restore" | "keep"> }) =>
      api.assistantUndoChangeset(v.id, v.decisions ? { decisions: v.decisions } : {}),
    onSettled: (_data, _err, v) => refreshAfterChangeset(qc, v),
  });
}

const assistantAdminKey = ["admin", "assistant", "settings"] as const;
/** 后台审计(ADR-090):对话记录列表和一轮的详情 */
export function useAdminAssistantRuns(q: AssistantAuditQuery) {
  return useQuery({ queryKey: ["admin", "assistant", "runs", q], queryFn: () => api.adminAssistantRuns(q), placeholderData: keepPreviousData, refetchOnWindowFocus: false });
}
export function useAdminAssistantRun(id: string | null) {
  return useQuery({ queryKey: ["admin", "assistant", "run", id], queryFn: () => api.adminAssistantRun(id!), enabled: !!id });
}
/** 小秘书翻了 Wiki 没找到答案的问题 */
export function useAdminWikiQuestions(q: WikiQuestionQuery) {
  return useQuery({ queryKey: ["admin", "wiki", "questions", q], queryFn: () => api.adminWikiQuestions(q), placeholderData: keepPreviousData });
}
export function useAdminHandleWikiQuestion() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, handled }: { id: string; handled: boolean }) => api.adminHandleWikiQuestion(id, handled),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["admin", "wiki", "questions"] }),
  });
}
export function useAdminAssistantSettings() {
  return useQuery({ queryKey: assistantAdminKey, queryFn: () => api.adminAssistantSettings(), refetchOnWindowFocus: false });
}
export function useAdminPatchAssistantSettings() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (patch: AssistantSettingsPatch) => api.adminPatchAssistantSettings(patch),
    onSuccess: (data) => {
      qc.setQueryData(assistantAdminKey, data);
      void qc.invalidateQueries({ queryKey: [...assistantQueryRoot, "status"] });
    },
  });
}

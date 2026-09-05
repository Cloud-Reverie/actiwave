import { z } from "zod";
import {
  CODEX_ENTITY_TYPE_VALUES,
  PROJECT_STATUS_VALUES,
  PROJECT_VISIBILITY_VALUES,
} from "@actiwave/db";
import { Graph, VariableDecl, type Graph as GraphT, type VariableDecl as VariableDeclT } from "@actiwave/dsl";
import { PagedSchema, PaginationQuerySchema, defineEndpoint, type EndpointDef } from "./common";

// P-11:复杂派生导出显式注解 + 惰性别名,防声明发射劣化
export const ProjectVariablesSchema: z.ZodType<VariableDeclT[]> = z.array(VariableDecl);

/**
 * 创作域契约(ADR-015):/api/creator/projects*。
 * 授权:Casbin 路径规则(creator 层,迁移 0006);资源级归属(owner)校验在 service。
 * 内容子资源(codex/shots/graph)M0 后续接入;本文件先落项目级 CRUD。
 */

// ---------- 视图 ----------

export const ProjectSummarySchema = z.object({
  id: z.uuid(),
  title: z.string(),
  synopsis: z.string().nullable(),
  status: z.enum(PROJECT_STATUS_VALUES),
  visibility: z.enum(PROJECT_VISIBILITY_VALUES),
  updatedAt: z.string(), // ISO
  createdAt: z.string(),
});
export type ProjectSummary = z.infer<typeof ProjectSummarySchema>;

export const ProjectDetailSchema = ProjectSummarySchema.extend({
  premise: z.string(),
  stylePrompt: z.string(),
  variables: ProjectVariablesSchema,
});
export type ProjectDetail = z.infer<typeof ProjectDetailSchema>;

// ---------- 输入 ----------

export const ProjectCreateSchema = z.object({
  title: z.string().trim().min(1, "标题不能为空").max(100),
  synopsis: z.string().trim().max(2000).optional(),
});
export type ProjectCreateInput = z.infer<typeof ProjectCreateSchema>;

export const ProjectUpdateSchema = z
  .object({
    title: z.string().trim().min(1).max(100).optional(),
    synopsis: z.string().trim().max(2000).nullable().optional(),
    premise: z.string().max(20_000).optional(),
    stylePrompt: z.string().max(2000).optional(),
    variables: ProjectVariablesSchema.optional(),
    visibility: z.enum(PROJECT_VISIBILITY_VALUES).optional(),
  })
  .refine((v) => Object.values(v).some((x) => x !== undefined), {
    message: "至少提供一个要更新的字段",
  });
export type ProjectUpdateInput = z.infer<typeof ProjectUpdateSchema>;

/** 实体卡视图(项目详情内嵌列表用) */
export const CodexEntitySummarySchema = z.object({
  id: z.uuid(),
  type: z.enum(CODEX_ENTITY_TYPE_VALUES),
  slug: z.string(),
  name: z.string(),
});
export type CodexEntitySummary = z.infer<typeof CodexEntitySummarySchema>;

/** 分镜轻表(分支图画布节点卡片用:id/title/intent,正文按需再取) */
export const ShotSummarySchema = z.object({
  id: z.string(), // = Shot.id(c_shots.slug)
  title: z.string().nullable(),
  intent: z.string().nullable(),
});
export type ShotSummary = z.infer<typeof ShotSummarySchema>;

/** 分支图画布数据:graph 为 null 表示项目尚未建图 */
export const ProjectGraphSchema: z.ZodType<ProjectGraph> = z.object({
  graph: Graph.nullable(),
  shots: z.array(ShotSummarySchema),
});
export type ProjectGraph = { graph: GraphT | null; shots: ShotSummary[] };

// ---------- 端点 ----------

export const creatorProjectListEndpoint = defineEndpoint({
  method: "GET",
  path: "/api/creator/projects",
  summary: "我的作品列表(当前用户,分页)",
  tag: "创作端",
  auth: true,
  query: PaginationQuerySchema,
  response: PagedSchema(ProjectSummarySchema),
  successStatus: 200,
});

export const creatorProjectCreateEndpoint = defineEndpoint({
  method: "POST",
  path: "/api/creator/projects",
  summary: "新建作品",
  tag: "创作端",
  auth: true,
  body: ProjectCreateSchema,
  response: ProjectDetailSchema,
  successStatus: 201,
});

export const creatorProjectGetEndpoint = defineEndpoint({
  method: "GET",
  path: "/api/creator/projects/{id}",
  summary: "作品详情",
  tag: "创作端",
  auth: true,
  params: { id: z.uuid() },
  response: ProjectDetailSchema,
  successStatus: 200,
  extraErrors: { 404: "作品不存在(或不属于你)" },
});

export const creatorProjectUpdateEndpoint = defineEndpoint({
  method: "PATCH",
  path: "/api/creator/projects/{id}",
  summary: "更新作品(标题/简介/前提/风格/变量/可见性)",
  tag: "创作端",
  auth: true,
  params: { id: z.uuid() },
  body: ProjectUpdateSchema,
  response: ProjectDetailSchema,
  successStatus: 200,
  extraErrors: { 404: "作品不存在(或不属于你)" },
});

export const creatorProjectDeleteEndpoint = defineEndpoint({
  method: "DELETE",
  path: "/api/creator/projects/{id}",
  summary: "删除作品(级联删除全部内容子资源)",
  tag: "创作端",
  auth: true,
  params: { id: z.uuid() },
  successStatus: 200,
  extraErrors: { 404: "作品不存在(或不属于你)" },
});

export const creatorProjectGraphEndpoint = defineEndpoint({
  method: "GET",
  path: "/api/creator/projects/{id}/graph",
  summary: "作品分支图(画布数据:graph + 分镜轻表)",
  tag: "创作端",
  auth: true,
  params: { id: z.uuid() },
  response: ProjectGraphSchema,
  successStatus: 200,
  extraErrors: { 404: "作品不存在(或不属于你)" },
});

export const creatorEndpoints: EndpointDef[] = [
  creatorProjectListEndpoint,
  creatorProjectCreateEndpoint,
  creatorProjectGetEndpoint,
  creatorProjectGraphEndpoint,
  creatorProjectUpdateEndpoint,
  creatorProjectDeleteEndpoint,
];

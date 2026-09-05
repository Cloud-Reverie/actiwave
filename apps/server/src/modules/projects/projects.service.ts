import { BadRequestException, Injectable, NotFoundException } from "@nestjs/common";
import type {
  ProjectCreateInput,
  ProjectDetail,
  ProjectGraph,
  ProjectSummary,
  ProjectUpdateInput,
} from "@actiwave/api";
import { Graph, validateVariables } from "@actiwave/dsl";
import { ProjectsRepository } from "./projects.repository";
import type { AuthUser } from "../../common/decorators/current-user.decorator";

/**
 * 创作端作品服务:归属隔离(只读写自己的;非作者一律 404 不泄露)。
 * 变量集变更走最小 Project 骨架过 validateProject(声明自洽:重名/类型/范围)。
 */
@Injectable()
export class ProjectsService {
  constructor(private readonly repo: ProjectsRepository) {}

  async list(
    user: AuthUser,
    query: { page: number; pageSize: number },
  ): Promise<{ items: ProjectSummary[]; total: number; page: number; pageSize: number }> {
    const { rows, total } = await this.repo.listByOwner(user.id, query.page, query.pageSize);
    return {
      items: rows.map((r) => ProjectsRepository.toSummary(r)),
      total,
      page: query.page,
      pageSize: query.pageSize,
    };
  }

  async get(user: AuthUser, id: string): Promise<ProjectDetail> {
    const row = await this.repo.findOwned(id, user.id);
    if (!row) throw new NotFoundException("作品不存在(或不属于你)");
    return ProjectsRepository.toDetail(row);
  }

  /** 分支图画布数据:归属校验同 get;doc 经 Graph.parse 兜底(坏数据给 400 而非脏渲染) */
  async getGraph(user: AuthUser, id: string): Promise<ProjectGraph> {
    const row = await this.repo.findOwned(id, user.id);
    if (!row) throw new NotFoundException("作品不存在(或不属于你)");
    const doc = await this.repo.findGraph(id);
    let graph: ProjectGraph["graph"] = null;
    if (doc !== undefined) {
      const parsed = Graph.safeParse(doc);
      if (!parsed.success) {
        throw new BadRequestException("分支图数据不符合 DSL schema,请检查存储内容");
      }
      graph = parsed.data;
    }
    return { graph, shots: await this.repo.listShotSummaries(id) };
  }

  async create(user: AuthUser, input: ProjectCreateInput): Promise<ProjectDetail> {
    const row = await this.repo.create({
      ownerId: user.id,
      title: input.title,
      synopsis: input.synopsis ?? null,
    });
    return ProjectsRepository.toDetail(row);
  }

  async update(user: AuthUser, id: string, patch: ProjectUpdateInput): Promise<ProjectDetail> {
    const existing = await this.repo.findOwned(id, user.id);
    if (!existing) throw new NotFoundException("作品不存在(或不属于你)");
    if (patch.variables) {
      // 变量集自洽校验(声明层:重名/类型/范围;跨引用在图/分镜保存时校验)
      const issues = validateVariables(patch.variables);
      if (issues.length > 0) {
        throw new BadRequestException(issues.map((i) => `${i.at}: ${i.message}`).join("; "));
      }
    }
    const fields: Parameters<ProjectsRepository["update"]>[1] = {};
    if (patch.title !== undefined) fields.title = patch.title;
    if (patch.synopsis !== undefined) fields.synopsis = patch.synopsis;
    if (patch.premise !== undefined) fields.premise = patch.premise;
    if (patch.stylePrompt !== undefined) fields.stylePrompt = patch.stylePrompt;
    if (patch.variables !== undefined) fields.variables = patch.variables;
    if (patch.visibility !== undefined) fields.visibility = patch.visibility;
    const row = await this.repo.update(id, fields);
    return ProjectsRepository.toDetail(row!);
  }

  async remove(user: AuthUser, id: string): Promise<void> {
    const existing = await this.repo.findOwned(id, user.id);
    if (!existing) throw new NotFoundException("作品不存在(或不属于你)");
    await this.repo.delete(id);
  }
}

import { ConflictException, Injectable, NotFoundException } from "@nestjs/common";
import { and, desc, eq, sql } from "drizzle-orm";
import type { AdminSampleWork, SampleWork } from "@actiwave/api";
import { cProjects, cProjectVersions, users } from "@actiwave/db";
import type { AuthUser } from "../../common/decorators/current-user.decorator";
import { db } from "../../infra/db/client";
import { WorksService } from "./works.service";

/** 能复制给别人的作品:公开、开放改编、当前版本留着可编辑的内容(和 WorksService.remix 的条件一致) */
const usable = sql<boolean>`(${cProjects.status} = 'published' and ${cProjects.visibility} = 'public' and ${cProjects.allowRemix} and ${cProjectVersions.sourceSnapshot} is not null)`;

/** 新手示例作品(ADR-093):管理员选一部公开作品,新手打开时复制成自己的一份 */
@Injectable()
export class SampleWorkService {
  constructor(private readonly works: WorksService) {}

  private async current(): Promise<{ id: string; title: string; author: string; version: number; usable: boolean } | undefined> {
    const [row] = await db.select({ id: cProjects.id, title: cProjects.title, author: users.nickname, version: cProjects.publishedVersion, usable: sql<boolean>`coalesce(${usable}, false)` })
      .from(cProjects).innerJoin(users, eq(users.id, cProjects.ownerId))
      .leftJoin(cProjectVersions, and(eq(cProjectVersions.projectId, cProjects.id), eq(cProjectVersions.version, cProjects.publishedVersion)))
      .where(eq(cProjects.sample, true));
    return row;
  }

  /** 我名下的那一份:最近复制的 */
  private async copyOf(sampleId: string, userId: string): Promise<string | null> {
    const [row] = await db.select({ id: cProjects.id }).from(cProjects)
      .where(and(eq(cProjects.ownerId, userId), sql`${cProjects.remixSource}->>'projectId' = ${sampleId}`)).orderBy(desc(cProjects.createdAt)).limit(1);
    return row?.id ?? null;
  }

  async view(user: AuthUser): Promise<SampleWork | null> {
    const sample = await this.current();
    if (!sample?.usable) return null;
    const { title, synopsis, coverUrl } = await this.works.workDetail(sample.id);
    return { id: sample.id, title, synopsis, coverUrl, copyId: await this.copyOf(sample.id, user.id) };
  }

  async open(user: AuthUser): Promise<{ projectId: string }> {
    const sample = await this.current();
    if (!sample?.usable) throw new NotFoundException("现在没有示例作品");
    const copy = await this.copyOf(sample.id, user.id);
    return copy ? { projectId: copy } : this.works.remix(sample.id, user, sample.version, "示例");
  }

  async adminView(): Promise<AdminSampleWork> {
    const sample = await this.current();
    return { work: sample ? { id: sample.id, title: sample.title, author: sample.author, usable: sample.usable } : null };
  }

  async set(projectId: string | null): Promise<AdminSampleWork> {
    await db.transaction(async (tx) => {
      await tx.update(cProjects).set({ sample: false }).where(eq(cProjects.sample, true));
      if (!projectId) return;
      const [work] = await tx.select({ usable }).from(cProjects)
        .innerJoin(cProjectVersions, and(eq(cProjectVersions.projectId, cProjects.id), eq(cProjectVersions.version, cProjects.publishedVersion)))
        .where(eq(cProjects.id, projectId));
      if (!work?.usable) throw new ConflictException("这部作品没有公开，或者没有开放改编");
      await tx.update(cProjects).set({ sample: true }).where(eq(cProjects.id, projectId));
    });
    return this.adminView();
  }
}

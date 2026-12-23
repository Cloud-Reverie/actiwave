import type { WorkProgress, WorkProgressMark } from "@actiwave/api";
import { readProjectGuide } from "@actiwave/api";
import { cAssets, cProjects, cProjectVersions, cShots, cStoryboardMaps } from "@actiwave/db";
import { Injectable, NotFoundException } from "@nestjs/common";
import { and, eq, sql } from "drizzle-orm";
import type { AuthUser } from "../../common/decorators/current-user.decorator";
import { AssetsService } from "../assets/assets.service";
import { ProjectsRepository } from "./projects.repository";
import { ProjectsService } from "./projects.service";

const busyStatus = (s: string | undefined) => s === "pending" || s === "generating";

/**
 * 作品做到哪儿了(ADR-094):侧栏右边的进度、概览的「下一步」、「画面与视频」和发布页的提醒共用一份。
 * 进度都从作品里真实有的东西算,不用创作者打勾;只有跳过的步骤和试玩时间记在 c_projects.guide 上。
 */
@Injectable()
export class ProgressService {
  constructor(
    private readonly repo: ProjectsRepository,
    private readonly projects: ProjectsService,
    private readonly assets: AssetsService,
  ) {}

  async get(user: AuthUser, id: string): Promise<WorkProgress> {
    const row = await this.repo.findOwned(id, user.id);
    if (!row) throw new NotFoundException("作品不存在(或不属于你)");
    const [wall, codex, changedAt] = await Promise.all([this.assets.frameWall(user, id), this.projects.codexList(user, id), this.changedAt(id)]);
    const guide = readProjectGuide(row.guide);
    const byShot = new Map<string, WorkProgress["shots"][number]["beats"]>(wall.shots.map((s) => [s.shotId, []]));
    for (const i of wall.items) {
      const frameBusy = i.candidates.some((c) => busyStatus(c.status));
      byShot.get(i.shotId)?.push({
        beatId: i.beatId,
        frameUrl: i.frameUrl,
        video: i.playing !== null,
        busy: busyStatus(i.video?.status) ? "video" : frameBusy ? "frame" : null,
        canFrame: i.first.kind === "none" || i.first.kind === "ai",
      });
    }
    return {
      characters: codex.entities.filter((e) => e.type === "character").map((e) => {
        const image = e.media.anchor?.url ?? e.media.slots.find((s) => s.url)?.url ?? null;
        return { slug: e.slug, name: e.name, ready: image !== null, imageUrl: image };
      }),
      shots: wall.shots.map((s) => ({ shotId: s.shotId, title: s.title, beats: byShot.get(s.shotId)! })),
      skipped: guide.skipped,
      playtest: !guide.playtestedAt ? "never" : new Date(guide.playtestedAt) >= changedAt ? "fresh" : "stale",
      published: row.status === "published" ? await this.published(id, row.publishedVersion, changedAt) : null,
    };
  }

  async mark(user: AuthUser, id: string, input: WorkProgressMark): Promise<WorkProgress> {
    const row = await this.repo.findOwned(id, user.id);
    if (!row) throw new NotFoundException("作品不存在(或不属于你)");
    const guide = readProjectGuide(row.guide);
    const next = input.action === "skip"
      ? { ...guide, skipped: [...new Set([...guide.skipped, input.step])] }
      : { ...guide, playtestedAt: new Date().toISOString() };
    // 不动 revision 和 updatedAt:这不是作品内容,不该让别处的编辑撞上版本冲突
    await this.repo.conn.update(cProjects).set({ guide: next }).where(eq(cProjects.id, id));
    return this.get(user, id);
  }

  /** 玩家看得到的东西最近一次变动:分镜(改剧本、换图)、剧情图、出好的视频、平台自动用上的图(那一下不动分镜的 updatedAt) */
  private async changedAt(id: string): Promise<Date> {
    const latest = async (rows: Promise<Array<{ at: string | null }>>) => new Date((await rows)[0]?.at ?? 0);
    const times = await Promise.all([
      latest(this.repo.conn.select({ at: sql<string | null>`max(${cShots.updatedAt})` }).from(cShots).where(eq(cShots.projectId, id))),
      latest(this.repo.conn.select({ at: sql<string | null>`max(${cStoryboardMaps.updatedAt})` }).from(cStoryboardMaps).where(eq(cStoryboardMaps.projectId, id))),
      latest(this.repo.conn.select({ at: sql<string | null>`max(${cAssets.updatedAt})` }).from(cAssets)
        .where(and(eq(cAssets.projectId, id), eq(cAssets.kind, "video"), eq(cAssets.adopted, true), eq(cAssets.status, "ready"), sql`${cAssets.provenance} ? 'beatId'`))),
      latest(this.repo.conn.select({ at: sql<string | null>`max(${cAssets.updatedAt})` }).from(cAssets)
        .where(and(eq(cAssets.projectId, id), eq(cAssets.kind, "image"), eq(cAssets.status, "ready"), sql`${cAssets.id}::text in (
          select n->'picked'->>'assetId' from ${cShots} s, jsonb_array_elements(case when jsonb_typeof(s.board->'nodes') = 'array' then s.board->'nodes' else '[]'::jsonb end) n where s.project_id = ${id})`))),
    ]);
    return times.reduce((a, b) => (b > a ? b : a));
  }

  private async published(id: string, version: number, changedAt: Date): Promise<WorkProgress["published"]> {
    const [v] = await this.repo.conn.select({ at: cProjectVersions.publishedAt }).from(cProjectVersions)
      .where(and(eq(cProjectVersions.projectId, id), eq(cProjectVersions.version, version)));
    return v ? { version, changed: changedAt > v.at } : null;
  }
}

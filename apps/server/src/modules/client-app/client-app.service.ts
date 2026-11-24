import { createHash, randomBytes } from "node:crypto";
import { BadRequestException, HttpException, HttpStatus, Injectable, NotFoundException } from "@nestjs/common";
import { hash, verify } from "@node-rs/argon2";
import { and, desc, eq, gte, lt, or, sql } from "drizzle-orm";
import type {
  AdminReport,
  AdminReportHandleInput,
  BlockedUser,
  CloudSave,
  CloudSavePutInput,
  CloudSavePutResult,
  CloudSaveSlot,
  WorkReportInput,
} from "@actiwave/api";
import { cCloudSaves, cProjects, cReports, cUserBlocks, userRoles, users, type CCloudSaveRow } from "@actiwave/db";
import { db } from "../../infra/db/client";
import { log } from "../../common/log";
import { CasbinService } from "../../common/casbin/casbin.service";
import type { AuthUser } from "../../common/decorators/current-user.decorator";

/** 举报限频:同一来源每小时最多 10 次;同一来源对同一作品 24 小时内只记一次 */
const REPORTS_PER_HOUR = 10;

/**
 * 移动端作品库相关的服务端能力(ADR-049):云存档、屏蔽、举报与下架、账号删除。
 * 资源归属在本层校验(Casbin 只管路由)。
 */
@Injectable()
export class ClientAppService {
  constructor(private readonly casbin: CasbinService) {}

  // ---------- 云存档 ----------

  /** slot：auto = 自动存档；progress = 剧情回廊游玩进度（ADR-053） */
  async getSave(user: AuthUser, projectId: string, slot: CloudSaveSlot = "auto"): Promise<CloudSave | null> {
    const [row] = await db.select().from(cCloudSaves)
      .where(and(eq(cCloudSaves.userId, user.id), eq(cCloudSaves.projectId, projectId), eq(cCloudSaves.slot, slot)));
    return row ? toSave(row) : null;
  }

  async putSave(user: AuthUser, projectId: string, input: CloudSavePutInput, slot: CloudSaveSlot = "auto"): Promise<CloudSavePutResult> {
    const [project] = await db.select({ id: cProjects.id }).from(cProjects).where(eq(cProjects.id, projectId));
    if (!project) throw new NotFoundException("作品不存在");
    const clientUpdatedAt = new Date(input.clientUpdatedAt);
    if (clientUpdatedAt.getTime() > Date.now() + 5 * 60_000) throw new BadRequestException("客户端时间超前过多");
    // 只在客户端时间更新时覆盖(多设备以最后写入为准);写入与比较在一条语句里完成
    const [written] = await db.insert(cCloudSaves)
      .values({ userId: user.id, projectId, slot, version: input.version, data: input.data as object, clientUpdatedAt })
      .onConflictDoUpdate({
        target: [cCloudSaves.userId, cCloudSaves.projectId, cCloudSaves.slot],
        set: { version: input.version, data: input.data as object, clientUpdatedAt, updatedAt: new Date() },
        // 用 lt() 让参数按列类型序列化(原生 sql 片段里的 Date 不会被转换)
        setWhere: lt(cCloudSaves.clientUpdatedAt, clientUpdatedAt),
      })
      .returning();
    if (written) return { accepted: true, save: toSave(written) };
    const current = await this.getSave(user, projectId, slot);
    return { accepted: false, save: current! };
  }

  async deleteSave(user: AuthUser, projectId: string, slot: CloudSaveSlot = "auto"): Promise<void> {
    await db.delete(cCloudSaves)
      .where(and(eq(cCloudSaves.userId, user.id), eq(cCloudSaves.projectId, projectId), eq(cCloudSaves.slot, slot)));
  }

  // ---------- 屏蔽 ----------

  async listBlocks(user: AuthUser): Promise<BlockedUser[]> {
    const rows = await db.select({ userId: cUserBlocks.blockedUserId, nickname: users.nickname, createdAt: cUserBlocks.createdAt })
      .from(cUserBlocks).innerJoin(users, eq(users.id, cUserBlocks.blockedUserId))
      .where(eq(cUserBlocks.userId, user.id)).orderBy(desc(cUserBlocks.createdAt));
    return rows.map((r) => ({ ...r, createdAt: r.createdAt.toISOString() }));
  }

  async addBlock(user: AuthUser, blockedUserId: string): Promise<void> {
    if (blockedUserId === user.id) throw new BadRequestException("不能屏蔽自己");
    const [target] = await db.select({ id: users.id }).from(users).where(eq(users.id, blockedUserId));
    if (!target) throw new NotFoundException("用户不存在");
    await db.insert(cUserBlocks).values({ userId: user.id, blockedUserId }).onConflictDoNothing();
  }

  async removeBlock(user: AuthUser, blockedUserId: string): Promise<void> {
    await db.delete(cUserBlocks).where(and(eq(cUserBlocks.userId, user.id), eq(cUserBlocks.blockedUserId, blockedUserId)));
  }

  // ---------- 举报 ----------

  async report(projectId: string, input: WorkReportInput, reporter: { userId: string | null; ip: string }): Promise<void> {
    const [project] = await db.select({ status: cProjects.status, visibility: cProjects.visibility }).from(cProjects).where(eq(cProjects.id, projectId));
    if (!project || project.status !== "published" || project.visibility === "private") throw new NotFoundException("作品不存在或未公开");
    const ipHash = createHash("sha256").update(reporter.ip).digest("hex");
    const source = reporter.userId ? eq(cReports.reporterId, reporter.userId) : eq(cReports.reporterIpHash, ipHash);
    const hourAgo = new Date(Date.now() - 3600_000);
    const [counted] = await db.select({ n: sql<number>`count(*)::int` }).from(cReports).where(and(source, gte(cReports.createdAt, hourAgo)));
    const n = counted?.n ?? 0;
    if (n >= REPORTS_PER_HOUR) throw new HttpException("举报过于频繁,请稍后再试", HttpStatus.TOO_MANY_REQUESTS);
    const dayAgo = new Date(Date.now() - 86400_000);
    const [dup] = await db.select({ id: cReports.id }).from(cReports)
      .where(and(source, eq(cReports.projectId, projectId), gte(cReports.createdAt, dayAgo)));
    if (dup) return; // 同一来源 24 小时内重复举报同一作品:幂等成功,不重复记
    await db.insert(cReports).values({
      projectId, reporterId: reporter.userId, reporterIpHash: ipHash, reason: input.reason, detail: input.detail || null,
    });
    log.warn("收到作品举报", { projectId, reason: input.reason });
  }

  async listReports(status?: AdminReport["status"]): Promise<AdminReport[]> {
    const rows = await db.select({ r: cReports, p: { title: cProjects.title, status: cProjects.status, ownerId: cProjects.ownerId, takenDownAt: cProjects.takenDownAt }, ownerNickname: users.nickname })
      .from(cReports).innerJoin(cProjects, eq(cProjects.id, cReports.projectId)).innerJoin(users, eq(users.id, cProjects.ownerId))
      .where(status ? eq(cReports.status, status) : undefined).orderBy(desc(cReports.createdAt)).limit(200);
    return rows.map(({ r, p, ownerNickname }) => toReport(r, p, ownerNickname));
  }

  async handleReport(admin: AuthUser, reportId: string, input: AdminReportHandleInput): Promise<AdminReport> {
    return db.transaction(async (tx) => {
      const [report] = await tx.select().from(cReports).where(eq(cReports.id, reportId)).for("update");
      if (!report) throw new NotFoundException("举报不存在");
      const now = new Date();
      const note = input.note || null;
      if (input.action === "takedown") {
        await tx.update(cProjects).set({ status: "offline", takenDownAt: now, takedownReason: note ?? report.reason, updatedAt: now })
          .where(eq(cProjects.id, report.projectId));
        // 同作品其他待处理举报一并结案
        await tx.update(cReports).set({ status: "actioned", handledBy: admin.id, handledAt: now, note })
          .where(and(eq(cReports.projectId, report.projectId), eq(cReports.status, "open")));
        log.warn("管理员下架作品", { projectId: report.projectId, reportId, adminId: admin.id });
      }
      await tx.update(cReports).set({ status: input.action === "takedown" ? "actioned" : "dismissed", handledBy: admin.id, handledAt: now, note })
        .where(eq(cReports.id, reportId));
      const [row] = await tx.select({ r: cReports, p: { title: cProjects.title, status: cProjects.status, ownerId: cProjects.ownerId, takenDownAt: cProjects.takenDownAt }, ownerNickname: users.nickname })
        .from(cReports).innerJoin(cProjects, eq(cProjects.id, cReports.projectId)).innerJoin(users, eq(users.id, cProjects.ownerId))
        .where(eq(cReports.id, reportId));
      return toReport(row!.r, row!.p, row!.ownerNickname);
    });
  }

  async releaseTakedown(projectId: string): Promise<void> {
    const [row] = await db.update(cProjects).set({ takenDownAt: null, takedownReason: null, updatedAt: new Date() })
      .where(eq(cProjects.id, projectId)).returning({ id: cProjects.id });
    if (!row) throw new NotFoundException("作品不存在");
  }

  // ---------- 账号删除 ----------

  /**
   * 删除账号(App Store 5.1.1(v)):清空可识别信息、移除角色、删除云存档与屏蔽关系、下线名下作品。
   * 作品的发布快照与文件保留(改编与历史引用依赖它们),隐私政策中说明。
   */
  async deleteAccount(user: AuthUser, password: string): Promise<void> {
    const [row] = await db.select({ passwordHash: users.passwordHash, status: users.status }).from(users).where(eq(users.id, user.id));
    if (!row || row.status === "deleted") throw new NotFoundException("用户不存在");
    if (!(await verify(row.passwordHash, password))) throw new BadRequestException("密码不正确");
    const placeholderHash = await hash(randomBytes(32).toString("hex"));
    await db.transaction(async (tx) => {
      const now = new Date();
      await tx.update(users).set({
        status: "deleted", username: `deleted-${user.id}`, nickname: "已注销用户", email: null, avatarUrl: null,
        passwordHash: placeholderHash, loginFailures: 0, lockedUntil: null, updatedAt: now,
      }).where(eq(users.id, user.id));
      await tx.delete(userRoles).where(eq(userRoles.userId, user.id));
      await tx.delete(cCloudSaves).where(eq(cCloudSaves.userId, user.id));
      await tx.delete(cUserBlocks).where(or(eq(cUserBlocks.userId, user.id), eq(cUserBlocks.blockedUserId, user.id)));
      await tx.update(cProjects).set({ status: "offline", updatedAt: now })
        .where(and(eq(cProjects.ownerId, user.id), eq(cProjects.status, "published")));
    });
    await this.casbin.reload();
    log.warn("用户删除了账号", { userId: user.id });
  }
}

function toSave(row: CCloudSaveRow): CloudSave {
  return {
    projectId: row.projectId, slot: row.slot, version: row.version, data: row.data,
    clientUpdatedAt: row.clientUpdatedAt.toISOString(), updatedAt: row.updatedAt.toISOString(),
  };
}

function toReport(
  r: typeof cReports.$inferSelect,
  p: { title: string; status: string; ownerId: string; takenDownAt: Date | null },
  ownerNickname: string,
): AdminReport {
  return {
    id: r.id, projectId: r.projectId, projectTitle: p.title, projectStatus: p.status, ownerId: p.ownerId, ownerNickname,
    reporterId: r.reporterId, reason: r.reason, detail: r.detail, status: r.status, note: r.note,
    handledAt: r.handledAt?.toISOString() ?? null, createdAt: r.createdAt.toISOString(), takenDownAt: p.takenDownAt?.toISOString() ?? null,
  };
}

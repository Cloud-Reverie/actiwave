/**
 * 接入我的 Codex(ADR-092):创作者自己电脑上的 OpenAI Codex 通过本机连接器(packages/codex-link)接进来。
 *
 * 连接:创作者在「自带模型」页点连接 → 平台生成一次性口令(10 分钟)和一段话 → 创作者把这段话贴给自己的 Codex,
 * Codex 在终端里跑安装命令 → 连接器用口令换这台电脑的长期凭证(库里只存哈希),装成登录后自动运行的后台服务。
 * 每位用户同一时间只连一台电脑,新连一台旧的作废。
 *
 * 任务:平台写一行 c_codex_link_jobs(queued)并 NOTIFY;连接器长轮询 jobs/next 领走(running,租约随心跳续),
 * 交回结果(done / failed)后 NOTIFY 结束;等结果的一方(文字技能、小秘书)按任务 id 醒。连接器只出站连平台,
 * 电脑上不开端口。server、agent、小秘书 worker 是不同进程,所以任务走数据库,不走进程内队列。
 *
 * 权限:只有所在套餐开了「自带模型」(codex.local)的创作者能连;套餐关掉、换到没开的套餐后,连接器下一次来就作废。
 */
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { BadRequestException, ConflictException, ForbiddenException, GoneException, HttpException, Injectable, Logger, NotFoundException, UnauthorizedException, type OnModuleDestroy, type OnModuleInit } from "@nestjs/common";
import { and, asc, desc, eq, gt, inArray, isNull, lt, sql } from "drizzle-orm";
import { cAiChannels, cAiModels, cAiSkillSettings, cAssets, cAssistantRuns, cAssistantThreads, cCodexLinkDevices, cGenerationExecutions, cProjects, cCodexLinkJobs, cCodexLinkPrefs, cCodexLinkTokens, users, type AiChannelOptions, type CAiChannelRow, type CAiModelRow, type CCodexLinkDeviceRow, type CCodexLinkJobRow, type CodexLinkJobKind } from "@actiwave/db";
import type {
  CodexLinkActivity, CodexLinkConnect, CodexLinkHeartbeatResult, CodexLinkImagePayload, CodexLinkJob, CodexLinkNextInput, CodexLinkPrefs, CodexLinkPrefsPatch, CodexLinkRedeemInput,
  CodexLinkRedeemResult, CodexLinkResultInput, CodexLinkSettings, CodexLinkStatus, CodexLinkTextPayload,
} from "@actiwave/api";
import { CODEX_ONLINE_MS, LOCAL_IMAGE_MODEL, codexFailureMessage, codexJobFailure, codexLinkOptions, enqueueCodexJob, expireCodexJobs } from "@actiwave/db/codex-link";
import { hydrateAssetFiles } from "@actiwave/db/files";
import { dispatchGeneration } from "@actiwave/db/jobs";
import { assetGenerateJob } from "@actiwave/queue";
import { db, postgresClient } from "../../infra/db/client";
import { queue } from "../../infra/queue";
import { storage } from "../../infra/storage";
import { env } from "../../config";
import { skillLabel } from "@actiwave/db/skills";
import { DONE_CHANNEL, JOBS_CHANNEL, hasCodexFeature, revokeDevicesOf } from "./devices";
import { CREATOR_LOCAL, CodexLocalProvider, LOCAL_TEXT_MODEL, localDeviceOf, localModelError, platformForced, type LocalJobRunner } from "./local-text";
import { imageKeyOf, imageProblem, mimeOfKey } from "./local-image";
import { LINK_VERSION, MIN_LINK_VERSION, SUPPORTED_OS } from "./version";
import { parseStepReply, stepPayloadOf } from "./local-assistant";
import type { KernelResponder } from "@actiwave/assistant-kernel";

export { LINK_VERSION, MIN_LINK_VERSION };

const TOKEN_TTL_MS = 10 * 60_000;
/** 最近这么久内有心跳算在线 */
const ONLINE_MS = CODEX_ONLINE_MS;
/** 跑着的任务的租约:连接器每次心跳续一次,过了还没续算电脑断开 */
const LEASE_MS = 90_000;
const HEARTBEAT_SEC = 30;
const POLL_SEC = 25;
const SWEEP_MS = 15_000;
/** 推荐值(设置里留空时用;不在这台电脑的模型列表里时连接器用 Codex 自己的默认模型) */
export const RECOMMENDED = {
  create: { model: "gpt-6.2-sol", effort: "medium" },
  assistant: { model: "gpt-6.1-terra", effort: "low" },
} as const;

const sha256 = (s: string) => createHash("sha256").update(s).digest("hex");
const newSecret = (prefix: string, bytes: number) => `${prefix}_${randomBytes(bytes).toString("base64url")}`;
const iso = (d: Date) => d.toISOString();

/** 比较 x.y.z 版本号 */
export function versionLess(a: string, b: string): boolean {
  const pa = a.split(".").map(Number), pb = b.split(".").map(Number);
  for (let i = 0; i < 3; i++) {
    if ((pa[i] ?? 0) !== (pb[i] ?? 0)) return (pa[i] ?? 0) < (pb[i] ?? 0);
  }
  return false;
}

/** 走本机的一次调用:哪台电脑、用 Codex 的哪个模型和思考强度(null = Codex 自己的默认),计费用的渠道和模型行 */
export interface LocalRoute {
  device: CCodexLinkDeviceRow;
  channel: CAiChannelRow;
  model: CAiModelRow;
  codexModel: string | null;
  effort: string | null;
}

/**
 * 设置里选的模型和思考强度 → 这台电脑上实际用的:没选用推荐值;模型不在这台电脑的列表里用 Codex 自己的默认模型,
 * 思考强度不在那个模型支持的里面也交给 Codex 默认。
 */
export function pickModel(device: Pick<CCodexLinkDeviceRow, "models">, model: string | null, effort: string | null, recommended: { model: string; effort: string }) {
  const wanted = device.models.find((m) => m.id === (model ?? recommended.model));
  const fallback = wanted ?? device.models.find((m) => m.isDefault) ?? null;
  const e = effort ?? recommended.effort;
  return { codexModel: wanted?.id ?? null, effort: fallback && fallback.efforts.includes(e) ? e : null };
}

export type LocalTextRoute = LocalRoute;

export interface EnqueueInput {
  userId: string;
  kind: CodexLinkJobKind;
  skill: string;
  projectId?: string | null;
  model?: string | null;
  effort?: string | null;
  payload: CodexLinkTextPayload;
}

/** 出图任务在库里的载荷:交给连接器的那几项,加上参考图是哪张、为哪个资产出的(只在平台这边用) */
export interface LocalImageJobPayload extends Omit<CodexLinkImagePayload, "refs"> {
  refs: Array<{ assetId: string; variant?: string }>;
  assetId: string;
}

/** 选模型的地方列出的「我的 Codex（本机）」 */
/** 任务队列里一张「我的 Codex」图的状态 */
export interface LocalImageTask {
  state: "queued" | "running" | "done" | "failed";
  device: string | null;
  online: boolean;
  startedAt: string | null;
  ahead: number;
}

export interface LocalOption { name: string; device: string | null; online: boolean; problem: string | null; defaultOn: boolean }

@Injectable()
export class CodexLinkService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger("CodexLink");
  /** 用户 id → 正在长轮询的连接器(有新任务时叫醒) */
  private readonly pollers = new Map<string, Set<() => void>>();
  /** 任务 id → 等结果的一方 */
  private readonly finishers = new Map<string, Set<() => void>>();
  private readonly listens: Array<{ unlisten: () => Promise<void> }> = [];
  private sweeper: NodeJS.Timeout | null = null;
  /** 进程在关:长轮询马上返回空,不再领任务 */
  private closing = false;

  async onModuleInit(): Promise<void> {
    for (const [channel, map] of [[JOBS_CHANNEL, this.pollers], [DONE_CHANNEL, this.finishers]] as const) {
      try {
        this.listens.push(await postgresClient.listen(channel, (key) => this.wake(map, key)));
      } catch (err) {
        this.logger.warn(`没订上通知 ${channel}(长轮询靠定时兜底): ${String(err)}`);
      }
    }
    this.sweeper = setInterval(() => void this.sweep().catch((err) => this.logger.warn(`清理过期任务出错: ${String(err)}`)), SWEEP_MS);
    this.sweeper.unref();
  }

  async onModuleDestroy(): Promise<void> {
    this.closing = true;
    if (this.sweeper) clearInterval(this.sweeper);
    for (const l of this.listens.splice(0)) await l.unlisten().catch(() => undefined);
    for (const map of [this.pollers, this.finishers]) for (const set of map.values()) for (const fn of set) fn();
  }

  private wake(map: Map<string, Set<() => void>>, key: string) {
    const set = map.get(key);
    if (set) for (const fn of [...set]) fn();
  }

  /** 等到被叫醒或超时(毫秒);signal 取消时立即返回 */
  private sleep(map: Map<string, Set<() => void>>, key: string, ms: number, signal?: AbortSignal): Promise<void> {
    return new Promise((done) => {
      let set = map.get(key);
      if (!set) map.set(key, (set = new Set()));
      const finish = () => {
        clearTimeout(timer);
        signal?.removeEventListener("abort", finish);
        set!.delete(finish);
        if (!set!.size) map.delete(key);
        done();
      };
      const timer = setTimeout(finish, Math.max(0, ms));
      signal?.addEventListener("abort", finish, { once: true });
      set.add(finish);
    });
  }

  private async options(): Promise<Required<AiChannelOptions>> {
    return codexLinkOptions(db);
  }

  private async settings(): Promise<CodexLinkSettings> {
    const o = await this.options();
    return {
      textLanes: o.textLanes, imageLanes: o.imageLanes, heartbeatSec: HEARTBEAT_SEC, pollSec: POLL_SEC,
      minVersion: MIN_LINK_VERSION, latestVersion: LINK_VERSION, latestSha256: this.packageSha256(),
    };
  }

  private pkgSha: { at: number; sha: string | null } | null = null;
  /** 最新版安装包的摘要(连接器自动更新时核对);包不在时为 null,连接器就不更新。读一次记一分钟 */
  private packageSha256(): string | null {
    if (this.pkgSha && Date.now() - this.pkgSha.at < 60_000) return this.pkgSha.sha;
    let sha: string | null = null;
    try {
      sha = createHash("sha256").update(this.packageFile(`codex-link-${LINK_VERSION}.tgz`)).digest("hex");
    } catch {
      sha = null;
    }
    this.pkgSha = { at: Date.now(), sha };
    return sha;
  }

  // ---------- 创作端 ----------

  private async activeDevice(userId: string): Promise<CCodexLinkDeviceRow | null> {
    const [row] = await db.select().from(cCodexLinkDevices).where(and(eq(cCodexLinkDevices.userId, userId), isNull(cCodexLinkDevices.revokedAt)));
    return row ?? null;
  }

  async prefs(userId: string): Promise<CodexLinkPrefs> {
    const [row] = await db.select().from(cCodexLinkPrefs).where(eq(cCodexLinkPrefs.userId, userId));
    return {
      createOn: row?.createOn ?? true, createModel: row?.createModel ?? null, createEffort: row?.createEffort ?? null,
      assistantOn: row?.assistantOn ?? true, assistantModel: row?.assistantModel ?? null, assistantEffort: row?.assistantEffort ?? null,
    };
  }

  async status(userId: string): Promise<CodexLinkStatus> {
    const [allowed, device, prefs] = await Promise.all([hasCodexFeature(db, userId), this.activeDevice(userId), this.prefs(userId)]);
    return {
      allowed,
      device: device && {
        id: device.id, name: device.name, os: device.os, arch: device.arch, codexVersion: device.codexVersion, linkVersion: device.linkVersion,
        planType: device.planType, models: device.models,
        online: Date.now() - device.lastSeenAt.getTime() < ONLINE_MS,
        connectedAt: iso(device.connectedAt), lastSeenAt: iso(device.lastSeenAt),
        outdated: versionLess(device.linkVersion, MIN_LINK_VERSION),
        agentsMdBytes: device.agentsMdBytes,
      },
      prefs,
      recommended: { create: { ...RECOMMENDED.create }, assistant: { ...RECOMMENDED.assistant } },
      link: { version: LINK_VERSION, minVersion: MIN_LINK_VERSION },
    };
  }

  /** 本月(UTC 月初起)交给电脑的任务统计和最近 8 个任务 */
  async activity(userId: string): Promise<CodexLinkActivity> {
    const since = new Date(Date.UTC(new Date().getUTCFullYear(), new Date().getUTCMonth(), 1));
    const ms = sql<number | null>`(extract(epoch from (${cCodexLinkJobs.finishedAt} - ${cCodexLinkJobs.claimedAt})) * 1000)`;
    // 过期了还没被领走的,是电脑没连上
    const code = sql<string>`case when ${cCodexLinkJobs.status} = 'expired' and ${cCodexLinkJobs.claimedAt} is null then 'offline' else coalesce(${cCodexLinkJobs.errorCode}, 'codex') end`;
    const [stats, failures, recent] = await Promise.all([
      db.select({ kind: cCodexLinkJobs.kind, n: sql<number>`count(*)::int`, avg: sql<number | null>`round(avg(${ms}))::int` })
        .from(cCodexLinkJobs).where(and(eq(cCodexLinkJobs.userId, userId), eq(cCodexLinkJobs.status, "done"), gt(cCodexLinkJobs.createdAt, since)))
        .groupBy(cCodexLinkJobs.kind),
      db.select({ code, n: sql<number>`count(*)::int` })
        .from(cCodexLinkJobs).where(and(eq(cCodexLinkJobs.userId, userId), inArray(cCodexLinkJobs.status, ["failed", "expired"]), gt(cCodexLinkJobs.createdAt, since)))
        .groupBy(sql`1`),
      db.select({ job: cCodexLinkJobs, title: cProjects.title, ms, code }).from(cCodexLinkJobs)
        .leftJoin(cProjects, eq(cProjects.id, cCodexLinkJobs.projectId))
        .where(eq(cCodexLinkJobs.userId, userId)).orderBy(desc(cCodexLinkJobs.createdAt)).limit(8),
    ]);
    const of = (kind: string) => stats.find((r) => r.kind === kind);
    const steps = of("step");
    return {
      month: {
        text: (of("text")?.n ?? 0) + (steps?.n ?? 0), textAvgMs: of("text")?.avg ?? null,
        image: of("image")?.n ?? 0, imageAvgMs: of("image")?.avg ?? null,
        failed: failures.reduce((n, r) => n + r.n, 0), failedBy: Object.fromEntries(failures.map((r) => [r.code, r.n])),
      },
      recent: recent.map(({ job, title, ms: took, code: failure }) => ({
        id: job.id, kind: job.kind, skill: job.skill, project: job.projectId && title !== null ? { id: job.projectId, title } : null,
        status: job.status, errorCode: job.status === "failed" || job.status === "expired" ? failure : null, ms: job.status === "done" && took !== null ? Math.round(Number(took)) : null, createdAt: iso(job.createdAt),
      })),
    };
  }

  /** 生成连接口令和那段话;同一用户之前没用的口令作废 */
  async connect(userId: string, origin: string): Promise<CodexLinkConnect> {
    if (!await hasCodexFeature(db, userId)) throw new ForbiddenException("所在套餐没有开通「自带模型」");
    const token = newSecret("cxt", 24);
    const expiresAt = new Date(Date.now() + TOKEN_TTL_MS);
    await db.transaction(async (tx) => {
      await tx.delete(cCodexLinkTokens).where(and(eq(cCodexLinkTokens.userId, userId), isNull(cCodexLinkTokens.usedAt)));
      await tx.insert(cCodexLinkTokens).values({ tokenHash: sha256(token), userId, expiresAt });
    });
    const command = `npx -y --package=${origin}/api/codex-link/pkg/codex-link-${LINK_VERSION}.tgz codex-link install --server ${origin} --token ${token}`;
    const host = new URL(origin).host;
    const paragraph = [
      `请帮我把这台电脑上的 Codex 接入凌波（ActiWave）创作中心（${host}），让我用自己的 Codex 为我本人的作品生成文字和图片。`,
      "",
      "1. 确认这台电脑是 macOS（目前只支持 macOS），并检查 Node.js 是否为 20 或更新版本。不满足时告诉我原因和解决办法，先不要继续。",
      "2. 运行下面的命令。它会安装凌波本机连接器，并设为登录电脑后在后台自动运行。连接器只负责把凌波发来的任务交给这台电脑上的 Codex，再把结果送回凌波，不会运行其他命令。除了它自己的目录（~/.actiwave/codex-link）和后台服务的设置文件，它只读两样东西：Codex 配置里 MCP 服务的名字（用来在任务里把它们关掉）和全局 AGENTS.md 的大小（只把字节数告诉凌波，不传内容）。凌波发布新版本时它会自动更新：只从凌波下载，核对校验值后才换上，新版连不上凌波会自动退回旧版。命令需要联网，请先征得我的同意：",
      `   ${command}`,
      "3. 把命令输出的最后一行原样告诉我。",
      "",
      "连接口令 10 分钟内有效，只能使用一次。日后要断开，在凌波的「自带模型」页点「断开」即可，连接器会自动停止并卸下。",
    ].join("\n");
    return { expiresAt: iso(expiresAt), command, paragraph };
  }

  async disconnect(userId: string): Promise<{ ok: true }> {
    await db.transaction((tx) => revokeDevicesOf(tx, [userId], "user"));
    return { ok: true };
  }

  async savePrefs(userId: string, patch: CodexLinkPrefsPatch): Promise<CodexLinkPrefs> {
    const now = new Date();
    await db.insert(cCodexLinkPrefs).values({ userId, ...patch, updatedAt: now })
      .onConflictDoUpdate({ target: cCodexLinkPrefs.userId, set: { ...patch, updatedAt: now } });
    return this.prefs(userId);
  }

  // ---------- 连接器 ----------

  /** 凭电脑凭证找到电脑;作废的回 410(连接器据此停止并卸掉后台服务),套餐没了功能的当场作废 */
  async authenticate(authorization: string | undefined): Promise<CCodexLinkDeviceRow> {
    const [scheme, token] = (authorization ?? "").split(" ");
    if (scheme?.toLowerCase() !== "bearer" || !token?.startsWith("cxl_")) throw new UnauthorizedException("缺少电脑凭证");
    const [device] = await db.select().from(cCodexLinkDevices).where(eq(cCodexLinkDevices.tokenHash, sha256(token)));
    if (!device) throw new UnauthorizedException("电脑凭证无效");
    if (device.revokedAt) throw new GoneException({ code: "revoked", reason: device.revokeReason, message: "这台电脑已经断开" });
    if (!await hasCodexFeature(db, device.userId)) {
      await db.transaction((tx) => revokeDevicesOf(tx, [device.userId], "feature_off"));
      throw new GoneException({ code: "revoked", reason: "feature_off", message: "所在套餐已停用「自带模型」" });
    }
    return device;
  }

  async redeem(input: CodexLinkRedeemInput): Promise<CodexLinkRedeemResult> {
    if (!SUPPORTED_OS.includes(input.device.os)) throw new BadRequestException("目前只支持 macOS 电脑,Windows 和 Linux 稍后开放");
    const deviceToken = newSecret("cxl", 32);
    const result = await db.transaction(async (tx) => {
      const [row] = await tx.select().from(cCodexLinkTokens).where(eq(cCodexLinkTokens.tokenHash, sha256(input.token))).for("update");
      if (!row || row.usedAt || row.expiresAt.getTime() <= Date.now()) {
        throw new BadRequestException(row?.usedAt ? "这个连接口令已经用过了,请回到凌波重新点「连接」" : "连接口令无效或已过期(10 分钟内有效),请回到凌波重新点「连接」");
      }
      if (!await hasCodexFeature(tx, row.userId)) throw new ForbiddenException("所在套餐没有开通「自带模型」");
      await revokeDevicesOf(tx, [row.userId], "replaced");
      const [device] = await tx.insert(cCodexLinkDevices).values({
        userId: row.userId, name: input.device.name, os: input.device.os, arch: input.device.arch,
        codexVersion: input.codexVersion, linkVersion: input.linkVersion, planType: input.planType, models: input.models, agentsMdBytes: input.agentsMdBytes ?? null,
        tokenHash: sha256(deviceToken),
      }).returning();
      await tx.update(cCodexLinkTokens).set({ usedAt: new Date(), deviceId: device!.id }).where(eq(cCodexLinkTokens.tokenHash, row.tokenHash));
      const [user] = await tx.select({ nickname: users.nickname, username: users.username }).from(users).where(eq(users.id, row.userId));
      return { deviceId: device!.id, userName: user?.nickname || user?.username || "" };
    });
    // 换下来的旧电脑那边排队的任务留给新电脑:叫醒新电脑的长轮询
    await db.execute(sql`select pg_notify(${JOBS_CHANNEL}, ${(await this.deviceUser(result.deviceId))})`);
    return { ...result, deviceToken, settings: await this.settings() };
  }

  private async deviceUser(deviceId: string): Promise<string> {
    const [row] = await db.select({ userId: cCodexLinkDevices.userId }).from(cCodexLinkDevices).where(eq(cCodexLinkDevices.id, deviceId));
    return row?.userId ?? "";
  }

  async heartbeat(device: CCodexLinkDeviceRow, input: { codexVersion?: string; linkVersion?: string; planType?: string | null; models?: CCodexLinkDeviceRow["models"]; agentsMdBytes?: number | null; running: string[] }): Promise<CodexLinkHeartbeatResult> {
    const now = new Date();
    await db.update(cCodexLinkDevices).set({
      lastSeenAt: now,
      ...(input.codexVersion !== undefined ? { codexVersion: input.codexVersion } : {}),
      ...(input.linkVersion !== undefined ? { linkVersion: input.linkVersion } : {}),
      ...(input.planType !== undefined ? { planType: input.planType } : {}),
      ...(input.models !== undefined ? { models: input.models } : {}),
      ...(input.agentsMdBytes !== undefined ? { agentsMdBytes: input.agentsMdBytes } : {}),
    }).where(eq(cCodexLinkDevices.id, device.id));
    let cancel: string[] = [];
    if (input.running.length) {
      const live = await db.update(cCodexLinkJobs).set({ leaseUntil: new Date(now.getTime() + LEASE_MS) })
        .where(and(inArray(cCodexLinkJobs.id, input.running), eq(cCodexLinkJobs.deviceId, device.id), eq(cCodexLinkJobs.status, "running")))
        .returning({ id: cCodexLinkJobs.id });
      cancel = input.running.filter((id) => !live.some((r) => r.id === id));
    }
    return { cancel, settings: await this.settings() };
  }

  /** 长轮询:有能接的任务就领走,没有就挂着等通知,最多 POLL_SEC 秒 */
  async next(device: CCodexLinkDeviceRow, input: CodexLinkNextInput, signal?: AbortSignal): Promise<CodexLinkJob | null> {
    if (versionLess(device.linkVersion, MIN_LINK_VERSION)) {
      throw new HttpException({ code: "outdated", message: `连接器版本太旧(${device.linkVersion}),请回到凌波重新连接一次` }, 426);
    }
    const kinds = (Object.keys(input.free) as CodexLinkJobKind[]).filter((k) => input.free[k] > 0);
    if (!kinds.length) return null;
    await db.update(cCodexLinkDevices).set({ lastSeenAt: new Date() }).where(eq(cCodexLinkDevices.id, device.id));
    const until = Date.now() + POLL_SEC * 1000;
    for (;;) {
      if (signal?.aborted || this.closing) return null;
      const job = await this.claim(device, kinds);
      if (job) return job;
      const left = until - Date.now();
      if (left <= 0) return null;
      // 通知没订上时也每 5 秒自己看一次
      await this.sleep(this.pollers, device.userId, Math.min(left, 5_000), signal);
    }
  }

  private async claim(device: CCodexLinkDeviceRow, kinds: CodexLinkJobKind[]): Promise<CodexLinkJob | null> {
    const o = await this.options();
    // 出图排队时按排队上限算期限,领走时改成从现在起按出图时限算
    const rows = await db.execute<{ id: string }>(sql`
      update ${cCodexLinkJobs} set status = 'running', device_id = ${device.id}, claimed_at = now(), lease_until = now() + ${`${LEASE_MS} milliseconds`}::interval,
        deadline_at = case when kind = 'image' then now() + ${`${o.imageTimeoutSec} seconds`}::interval else deadline_at end
      where id = (
        select id from ${cCodexLinkJobs}
        where user_id = ${device.userId} and status = 'queued' and deadline_at > now() and kind in ${sql.raw(`(${kinds.map((k) => `'${k}'`).join(", ")})`)}
        order by created_at limit 1 for update skip locked)
      returning id`);
    const id = [...rows][0]?.id;
    if (!id) return null;
    const [job] = await db.select().from(cCodexLinkJobs).where(eq(cCodexLinkJobs.id, id));
    return job ? this.jobView(job) : null;
  }

  private jobView(job: CCodexLinkJobRow): CodexLinkJob {
    const payload: CodexLinkJob["payload"] = job.kind === "image"
      ? (({ prompt, width, height, refs }: LocalImageJobPayload) => ({ prompt, width, height, refs: refs.length }))(job.payload as LocalImageJobPayload)
      : job.payload as CodexLinkTextPayload;
    return { id: job.id, kind: job.kind, model: job.model, effort: job.effort, payload, deadlineAt: iso(job.deadlineAt) };
  }

  /** 连接器在跑的这个任务(属于这台电脑、正在跑);不是的话按情况报错 */
  private async runningJob(device: CCodexLinkDeviceRow, jobId: string): Promise<CCodexLinkJobRow> {
    const [job] = await db.select().from(cCodexLinkJobs).where(eq(cCodexLinkJobs.id, jobId));
    if (!job || job.userId !== device.userId) throw new NotFoundException("任务不存在");
    if (job.status !== "running" || job.deviceId !== device.id) throw new ConflictException("任务已经结束或交给了别的电脑,结果不再收");
    return job;
  }

  /** 出图任务的第 n 张参考图(从 0 起) */
  async refImage(device: CCodexLinkDeviceRow, jobId: string, n: number): Promise<{ body: Uint8Array; mime: string }> {
    const job = await this.runningJob(device, jobId);
    const ref = job.kind === "image" ? (job.payload as LocalImageJobPayload).refs[n] : undefined;
    if (!ref || !job.projectId) throw new NotFoundException("没有这张参考图");
    const [row] = await db.select().from(cAssets).where(and(eq(cAssets.id, ref.assetId), eq(cAssets.projectId, job.projectId))).limit(1);
    const key = row ? imageKeyOf((await hydrateAssetFiles(db, [row]))[0]!, ref.variant) : null;
    if (!key) throw new NotFoundException("参考图不在了");
    return { body: await storage.get(key), mime: mimeOfKey(key) };
  }

  /**
   * 连接器交回出图结果:认格式、读尺寸,存成文件,任务记完成并附上文件的摘要(agent 据此核对后写进作品);
   * 不能用的图不存,任务按「没通过检查」失败。都会叫醒 agent 马上接手。
   */
  async submitImage(device: CCodexLinkDeviceRow, jobId: string, body: Uint8Array, mime: string | undefined, meta: { model?: string; effort?: string; ms?: number }): Promise<{ ok: true }> {
    const job = await this.runningJob(device, jobId);
    if (job.kind !== "image") throw new BadRequestException("这个任务不是出图任务");
    const checked = imageProblem(body, mime);
    const now = new Date();
    let set: Partial<typeof cCodexLinkJobs.$inferInsert>;
    if ("problem" in checked) {
      set = { status: "failed", error: `你的 Codex 返回的图片没有通过平台的检查：${checked.problem}`, errorCode: "rejected" };
    } else {
      const { info } = checked;
      const storageKey = `blobs/${randomUUID()}.${info.ext}`;
      await storage.put(storageKey, body, info.mime);
      set = { status: "done", error: null, errorCode: null, result: {
        storageKey, sha256: createHash("sha256").update(body).digest("hex"), size: body.byteLength, ext: info.ext, mime: info.mime,
        width: info.width, height: info.height, model: meta.model ?? job.model ?? "", effort: meta.effort ?? job.effort, ms: meta.ms ?? now.getTime() - (job.claimedAt ?? now).getTime(),
      } };
    }
    const done = await db.update(cCodexLinkJobs).set({ ...set, finishedAt: now, leaseUntil: null })
      .where(and(eq(cCodexLinkJobs.id, jobId), eq(cCodexLinkJobs.status, "running"))).returning({ id: cCodexLinkJobs.id });
    if (!done.length) throw new ConflictException("任务已经结束,结果不再收");
    await db.execute(sql`select pg_notify(${DONE_CHANNEL}, ${jobId})`);
    await this.wakeGeneration(jobId);
    return { ok: true };
  }

  /** 出图任务结束了:叫醒 agent 接手这次生成(任务 id 就是执行记录的 id);叫不醒也不要紧,agent 自己会定时来看 */
  private async wakeGeneration(jobId: string): Promise<void> {
    try {
      await db.transaction(async (tx) => {
        const [run] = await tx.select({ assetId: cGenerationExecutions.assetId }).from(cGenerationExecutions).where(eq(cGenerationExecutions.id, jobId));
        if (!run?.assetId) return;
        await tx.select({ id: cAssets.id }).from(cAssets).where(eq(cAssets.id, run.assetId)).for("update");
        await dispatchGeneration(tx, queue, assetGenerateJob, run.assetId);
      });
    } catch (err) {
      this.logger.warn(`叫醒出图任务失败(等 agent 定时查): ${String(err)}`);
    }
  }

  async submit(device: CCodexLinkDeviceRow, jobId: string, input: CodexLinkResultInput): Promise<{ ok: true }> {
    const job = await this.runningJob(device, jobId);
    if (input.ok && job.kind === "image") throw new BadRequestException("出图的结果要交到 /jobs/:id/image");
    const now = new Date();
    const set = input.ok
      ? { status: "done" as const, result: { text: input.text, model: input.model, effort: input.effort, usage: input.usage, ms: input.ms }, error: null, errorCode: null }
      : { status: "failed" as const, error: input.message, errorCode: input.code };
    const done = await db.update(cCodexLinkJobs).set({ ...set, finishedAt: now, leaseUntil: null })
      .where(and(eq(cCodexLinkJobs.id, jobId), eq(cCodexLinkJobs.status, "running"))).returning({ id: cCodexLinkJobs.id });
    if (!done.length) throw new ConflictException("任务已经结束,结果不再收");
    await db.execute(sql`select pg_notify(${DONE_CHANNEL}, ${jobId})`);
    if (job.kind === "image") await this.wakeGeneration(jobId);
    return { ok: true };
  }

  /** 连接器卸载时注销自己 */
  async unregister(device: CCodexLinkDeviceRow): Promise<{ ok: true }> {
    await db.transaction((tx) => revokeDevicesOf(tx, [device.userId], "user"));
    return { ok: true };
  }

  // ---------- 平台内部:选路、排任务、等结果(文字技能、出图和小秘书用) ----------

  /** 本机模型行(文字或图片)和它的渠道,技能允不允许用本机 */
  private async localModel(modelKey: string, skill: string) {
    const [[row], [settings]] = await Promise.all([
      db.select({ model: cAiModels, channel: cAiChannels }).from(cAiModels).innerJoin(cAiChannels, eq(cAiChannels.id, cAiModels.channelId))
        .where(and(eq(cAiModels.key, modelKey), eq(cAiChannels.protocol, CREATOR_LOCAL))).limit(1),
      db.select({ allow: cAiSkillSettings.allowCreatorLocal }).from(cAiSkillSettings).where(eq(cAiSkillSettings.skill, skill)).limit(1),
    ]);
    // 技能还没有后台设置行时按允许算(开关默认开)
    return { row, allowed: !settings || settings.allow };
  }

  /**
   * 这次调用走不走创作者本机(ADR-092 第二、三期)。named = 作品里点名了「我的 Codex」:用不了时抛错(不换平台模型)。
   * 没点名时:套餐开了、渠道开着、技能允许、「创作时默认使用我的 Codex」开着、连着电脑(出图还要 ChatGPT 套餐能出图),才走本机;
   * 否则返回 null 走平台模型。网页「改用平台模型」(x-ai-route: platform)和确认卡上选了平台模型(platform)时一律返回 null。
   * 小秘书发起的(第四期,originRef = 那一轮的 id):按那个对话用哪边——对话选了平台模型走平台;选了我的 Codex 或作品里点名了时,
   * 用不了就返回原因(不换平台模型);只是「小秘书默认使用我的 Codex」开着时,用不了按平台模型。模型和思考强度用小秘书的那一组。
   */
  private async route(modelKey: string, userId: string | undefined, skill: string,
    opts: { named?: boolean; origin?: string; originRef?: string; platform?: boolean }): Promise<LocalRoute | { unusable: string } | null> {
    let named = opts.named === true;
    if (!userId || platformForced() || opts.platform) return null;
    const assistant = opts.origin === "assistant";
    if (opts.origin && !assistant && opts.origin !== "manual" && opts.origin !== "batch") return null;
    let threadRoute: "local" | "platform" | null = null;
    if (assistant) {
      if (!opts.originRef) return null;
      threadRoute = await this.threadRouteOfRun(opts.originRef);
      if (threadRoute === "platform") return null;
      named ||= threadRoute === "local";
    }
    const [allowed, device, prefs, { row, allowed: skillAllows }] = await Promise.all([
      hasCodexFeature(db, userId), this.activeDevice(userId), this.prefs(userId), this.localModel(modelKey, skill),
    ]);
    const tail = assistant ? "" : "，请换一个模型";
    const unusable = (detail: string) => (named ? { unusable: detail } : null);
    if (!allowed) return unusable(`所在套餐没有开通「自带模型」${tail}`);
    if (!row || !row.channel.enabled || row.model.scope === "offline") return unusable(`平台暂停了「我的 Codex」${tail}`);
    if (!skillAllows) return unusable(`「${skillLabel(skill)}」不能使用「我的 Codex」${tail}`);
    if (!device) return unusable(assistant ? "还没有连接电脑，请先在「自带模型」页连接" : "还没有连接电脑，请先在「自带模型」页连接，或者换一个模型");
    if (modelKey === LOCAL_IMAGE_MODEL && device.planType === "free") return unusable(`这台电脑登录的 ChatGPT 套餐不能生成图片${tail}`);
    if (assistant) {
      if (!named && !prefs.assistantOn) return null;
      return { device, channel: row.channel, model: row.model, ...pickModel(device, prefs.assistantModel, prefs.assistantEffort, RECOMMENDED.assistant) };
    }
    if (!named && !prefs.createOn) return null;
    return { device, channel: row.channel, model: row.model, ...pickModel(device, prefs.createModel, prefs.createEffort, RECOMMENDED.create) };
  }

  /** 小秘书的一轮所在的对话选了用哪边的模型(null = 按默认设置) */
  private async threadRouteOfRun(runId: string): Promise<"local" | "platform" | null> {
    const [row] = await db.select({ route: cAssistantThreads.modelRoute }).from(cAssistantRuns)
      .innerJoin(cAssistantThreads, eq(cAssistantThreads.id, cAssistantRuns.threadId)).where(eq(cAssistantRuns.id, runId)).limit(1);
    return row?.route ?? null;
  }

  /** 这次文字调用走不走创作者本机(见 route);点名了却用不了时抛 LocalModelError */
  async textRoute(userId: string | undefined, skill: string, opts: { named?: boolean; origin?: string; originRef?: string; platform?: boolean } = {}): Promise<LocalRoute | null> {
    const r = await this.route(LOCAL_TEXT_MODEL, userId, skill, opts);
    if (r && "unusable" in r) throw localModelError("disabled", skill, r.unusable);
    return r;
  }

  /** 这次出图走不走创作者本机(第三期,见 route);点名了却用不了时返回原因,由调用方拦下 */
  imageRoute(userId: string | undefined, skill: string, opts: { named?: boolean; origin?: string; originRef?: string; platform?: boolean } = {}): Promise<LocalRoute | { unusable: string } | null> {
    return this.route(LOCAL_IMAGE_MODEL, userId, skill, opts);
  }

  /**
   * 选模型的地方列出的「我的 Codex（本机）」:套餐开了、平台没暂停、技能允许、连着电脑才能选;
   * 用不了时给原因(选择器只在作品还选着它时显示,标「（已停用）」)。渠道不在(迁移前)、套餐没有这项功能且从没连过电脑时返回 null。
   * defaultOn:「创作时默认使用我的 Codex」开着并且能用(没选模型的地方走本机)。
   */
  private async option(modelKey: string, userId: string, skill: string, purpose: string): Promise<LocalOption | null> {
    const [allowed, device, prefs, { row, allowed: skillAllows }] = await Promise.all([
      hasCodexFeature(db, userId), this.activeDevice(userId), this.prefs(userId), this.localModel(modelKey, skill),
    ]);
    if (!row) return null;
    // 套餐没有这项功能、也从没连过电脑的创作者:选项里不出现(连过的保留,作品还选着它时显示原因)
    if (!allowed && !(await db.select({ id: cCodexLinkDevices.id }).from(cCodexLinkDevices).where(eq(cCodexLinkDevices.userId, userId)).limit(1)).length) return null;
    const problem = !allowed ? "你的套餐已不包含「自带模型」，请换一个模型"
      : !row.channel.enabled || row.model.scope === "offline" ? "平台暂停了「我的 Codex」，请换一个模型"
      : !skillAllows ? `${purpose}现在不能使用「我的 Codex」，请换一个模型`
      : !device ? "还没有连接电脑，请先在「自带模型」页连接"
      : modelKey === LOCAL_IMAGE_MODEL && device.planType === "free" ? "这台电脑登录的 ChatGPT 套餐不能生成图片"
      : null;
    return { name: row.model.name, device: device?.name ?? null, online: !!device && Date.now() - device.lastSeenAt.getTime() < ONLINE_MS, problem,
      defaultOn: !problem && prefs.createOn };
  }

  textOption(userId: string, skill: string): Promise<LocalOption | null> {
    return this.option(LOCAL_TEXT_MODEL, userId, skill, "写提示词");
  }

  imageOption(userId: string, skill: string): Promise<LocalOption | null> {
    return this.option(LOCAL_IMAGE_MODEL, userId, skill, "出图");
  }

  /** 交给本机写文字的模型适配器 */
  localTextProvider(route: LocalTextRoute, job: { userId: string; skill: string; projectId?: string | null }): CodexLocalProvider {
    const runner: LocalJobRunner = {
      enqueue: (input) => this.enqueue(input),
      wait: (id, signal) => this.wait(id, signal),
      device: async (id) => {
        const [d] = id && id !== route.device.id ? await db.select().from(cCodexLinkDevices).where(eq(cCodexLinkDevices.id, id)) : [];
        return localDeviceOf(d ?? route.device);
      },
    };
    return new CodexLocalProvider(runner, { ...job, model: route.codexModel, effort: route.effort });
  }

  /**
   * 小秘书这个对话用不用我的 Codex(第四期):对话自己选了就按它;没选按「小秘书默认使用我的 Codex」。
   * 选了我的 Codex 却用不了时返回原因(这一轮停下,问创作者要不要改用平台模型);只是默认开着、用不了时按平台模型。
   * 电脑不在线不算用不了:任务排着等一会儿(offlineWaitSec),等不到再停下来问。
   */
  async assistantRoute(userId: string, skill: string, threadRoute: "local" | "platform" | null): Promise<LocalRoute | { unusable: string } | null> {
    if (threadRoute === "platform") return null;
    const [allowed, device, prefs, { row, allowed: skillAllows }] = await Promise.all([
      hasCodexFeature(db, userId), this.activeDevice(userId), this.prefs(userId), this.localModel(LOCAL_TEXT_MODEL, skill),
    ]);
    if (threadRoute !== "local" && !prefs.assistantOn) return null;
    const unusable = (detail: string) => (threadRoute === "local" ? { unusable: detail } : null);
    if (!allowed) return unusable("你的套餐已不包含「自带模型」");
    if (!row || !row.channel.enabled || row.model.scope === "offline") return unusable("平台暂停了「我的 Codex」");
    if (!skillAllows) return unusable("小秘书现在不能使用「我的 Codex」");
    if (!device) return unusable("还没有连接电脑，请先在「自带模型」页连接");
    return { device, channel: row.channel, model: row.model, ...pickModel(device, prefs.assistantModel, prefs.assistantEffort, RECOMMENDED.assistant) };
  }

  /**
   * 小秘书面板顶部「我的 Codex」标记的状态(第四期):哪台电脑、在不在线、用不了的原因、默认开没开、实际用的模型和强度。
   * 套餐没有这项功能、也从没连过电脑时返回 null(不显示标记)
   */
  async assistantOption(userId: string, skill: string): Promise<{ device: string | null; online: boolean; problem: string | null; defaultOn: boolean;
    model: string | null; effort: string | null } | null> {
    const base = await this.option(LOCAL_TEXT_MODEL, userId, skill, "小秘书");
    if (!base) return null;
    const [device, prefs] = await Promise.all([this.activeDevice(userId), this.prefs(userId)]);
    const pick = device ? pickModel(device, prefs.assistantModel, prefs.assistantEffort, RECOMMENDED.assistant) : { codexModel: null, effort: null };
    // 界面上显示模型的名字;交给 Codex 默认时显示默认模型的名字
    const used = device?.models.find((m) => m.id === pick.codexModel) ?? device?.models.find((m) => m.isDefault) ?? null;
    return { device: base.device, online: base.online, problem: base.problem, defaultOn: prefs.assistantOn, model: used?.displayName ?? null, effort: pick.effort };
  }

  /**
   * 小秘书内核的「模型」:每一步排一个 step 任务交给电脑,等它按约定的 JSON 交回(见 local-assistant.ts)。
   * 失败(离线、超时、额度用完)不换平台模型:这一步以「没发生费用」的错误结束,meta.localFailure 带上原因,由对话停下来问
   */
  assistantResponder(route: LocalRoute, job: { userId: string; skill: string; projectId?: string | null }): KernelResponder {
    return async (call) => {
      const id = await this.enqueue({ userId: job.userId, kind: "step", skill: job.skill, projectId: job.projectId ?? null,
        model: route.codexModel, effort: route.effort, payload: stepPayloadOf(call) });
      const row = await this.wait(id, call.signal);
      if (call.signal?.aborted) return { error: "已取消" };
      const result = row.result as { text?: unknown; model?: unknown; effort?: unknown; ms?: unknown; usage?: Record<string, number> | null } | null;
      if (row.status !== "done" || !result || typeof result.text !== "string") {
        const failure = codexJobFailure(row);
        return { error: codexFailureMessage(failure.code, failure.detail), notAccepted: true, meta: { localFailure: failure.code } };
      }
      const u = result.usage;
      const cached = u?.cachedInputTokens ?? 0;
      const [other] = row.deviceId && row.deviceId !== route.device.id
        ? await db.select().from(cCodexLinkDevices).where(eq(cCodexLinkDevices.id, row.deviceId)) : [];
      const device = localDeviceOf(other ?? route.device);
      return {
        ...parseStepReply(result.text),
        ...(u ? { usage: { input: Math.max(0, (u.inputTokens ?? 0) - cached), output: u.outputTokens ?? 0, cacheRead: cached, cacheWrite: 0 } } : {}),
        meta: { local: { ...device, model: typeof result.model === "string" ? result.model : route.codexModel ?? "",
          effort: typeof result.effort === "string" ? result.effort : null, ms: typeof result.ms === "number" ? result.ms : 0 } },
      };
    };
  }

  /** 这位用户现在连着的电脑(在线不在线都算) */
  device(userId: string): Promise<CCodexLinkDeviceRow | null> {
    return this.activeDevice(userId);
  }

  /**
   * 任务队列里「我的 Codex」出图的状态(ADR-092 第三期);任务 id = 生成执行记录的 id。
   * 排队中的算出前面还有几张(同一位用户、更早排的、还没结束的出图任务)
   */
  async imageTasks(userId: string, ids: string[]): Promise<Map<string, LocalImageTask>> {
    const out = new Map<string, LocalImageTask>();
    if (ids.length === 0) return out;
    const [device, rows] = await Promise.all([
      this.activeDevice(userId),
      db.select({ id: cCodexLinkJobs.id, status: cCodexLinkJobs.status, createdAt: cCodexLinkJobs.createdAt, claimedAt: cCodexLinkJobs.claimedAt })
        .from(cCodexLinkJobs).where(and(eq(cCodexLinkJobs.userId, userId), inArray(cCodexLinkJobs.id, ids))),
    ]);
    const online = !!device && Date.now() - device.lastSeenAt.getTime() < ONLINE_MS;
    const open = rows.some((r) => r.status === "queued")
      ? await db.select({ id: cCodexLinkJobs.id, createdAt: cCodexLinkJobs.createdAt }).from(cCodexLinkJobs)
        .where(and(eq(cCodexLinkJobs.userId, userId), eq(cCodexLinkJobs.kind, "image"), inArray(cCodexLinkJobs.status, ["queued", "running"])))
      : [];
    for (const r of rows) {
      const state = r.status === "queued" || r.status === "running" || r.status === "done" ? r.status : "failed";
      out.set(r.id, {
        state, device: device?.name ?? null, online, startedAt: r.claimedAt?.toISOString() ?? null,
        ahead: state === "queued" ? open.filter((o) => o.id !== r.id && o.createdAt <= r.createdAt).length : 0,
      });
    }
    return out;
  }

  /** 这位用户现在有没有在线的电脑 */
  async online(userId: string): Promise<CCodexLinkDeviceRow | null> {
    const device = await this.activeDevice(userId);
    return device && Date.now() - device.lastSeenAt.getTime() < ONLINE_MS ? device : null;
  }

  /** 排一个任务(电脑不在线时只在队列里等一小会儿,连接器可能正在重连,过了就算失败) */
  async enqueue(input: EnqueueInput): Promise<string> {
    return enqueueCodexJob(db, input);
  }

  /** 等任务结束(完成、失败、取消、过期);signal 取消时把任务也取消 */
  async wait(jobId: string, signal?: AbortSignal): Promise<CCodexLinkJobRow> {
    for (;;) {
      const [job] = await db.select().from(cCodexLinkJobs).where(eq(cCodexLinkJobs.id, jobId));
      if (!job) throw new NotFoundException("任务不存在");
      if (!["queued", "running"].includes(job.status)) return job;
      if (signal?.aborted) {
        await this.cancel(jobId, "已取消");
        continue;
      }
      if (job.deadlineAt.getTime() <= Date.now()) {
        await this.expire([jobId]);
        continue;
      }
      await this.sleep(this.finishers, jobId, Math.min(5_000, job.deadlineAt.getTime() - Date.now() + 50), signal);
    }
  }

  async cancel(jobId: string, message: string): Promise<void> {
    const rows = await db.update(cCodexLinkJobs).set({ status: "cancelled", error: message, errorCode: "cancelled", finishedAt: new Date(), leaseUntil: null })
      .where(and(eq(cCodexLinkJobs.id, jobId), inArray(cCodexLinkJobs.status, ["queued", "running"]))).returning({ id: cCodexLinkJobs.id });
    if (!rows.length) return;
    await db.execute(sql`select pg_notify(${DONE_CHANNEL}, ${jobId})`);
    await this.wakeImage(jobId);
  }

  private async expire(ids: string[]): Promise<void> {
    for (const id of await expireCodexJobs(db, ids)) await this.wakeImage(id);
  }

  /** 结束的是出图任务时叫醒 agent */
  private async wakeImage(jobId: string): Promise<void> {
    const [job] = await db.select({ kind: cCodexLinkJobs.kind }).from(cCodexLinkJobs).where(eq(cCodexLinkJobs.id, jobId));
    if (job?.kind === "image") await this.wakeGeneration(jobId);
  }

  /**
   * 定时清理:过了期限的任务算过期;租约过了还没续的(连接器断了)算失败;
   * 排着队的出图任务,电脑掉线超过离线等待时间的,按电脑没连上结束(出图排队上限很长,不能一直挂着)。
   */
  async sweep(): Promise<void> {
    const now = new Date();
    const late = await db.select({ id: cCodexLinkJobs.id }).from(cCodexLinkJobs)
      .where(and(inArray(cCodexLinkJobs.status, ["queued", "running"]), lt(cCodexLinkJobs.deadlineAt, now))).orderBy(asc(cCodexLinkJobs.createdAt)).limit(500);
    await this.expire(late.map((r) => r.id));
    const { offlineWaitSec } = await this.options();
    const stranded = await db.execute<{ id: string }>(sql`
      select j.id from ${cCodexLinkJobs} j
      where j.status = 'queued' and j.created_at < now() - ${`${offlineWaitSec} seconds`}::interval
        and not exists (select 1 from ${cCodexLinkDevices} d where d.user_id = j.user_id and d.revoked_at is null
          and d.last_seen_at > now() - ${`${ONLINE_MS + offlineWaitSec * 1000} milliseconds`}::interval)
      order by j.created_at limit 500`);
    await this.expire([...stranded].map((r) => r.id));
    const lost = await db.update(cCodexLinkJobs).set({ status: "failed", errorCode: "offline", error: "电脑在任务进行中断开了", finishedAt: now, leaseUntil: null })
      .where(and(eq(cCodexLinkJobs.status, "running"), lt(cCodexLinkJobs.leaseUntil, now), gt(cCodexLinkJobs.deadlineAt, now)))
      .returning({ id: cCodexLinkJobs.id, kind: cCodexLinkJobs.kind });
    for (const r of lost) {
      await db.execute(sql`select pg_notify(${DONE_CHANNEL}, ${r.id})`);
      if (r.kind === "image") await this.wakeGeneration(r.id);
    }
  }

  /** 安装包文件(npm pack 的结果,镜像构建时放进 CODEX_LINK_PKG_DIR) */
  packageFile(file: string): Buffer {
    if (!/^codex-link-\d+\.\d+\.\d+\.tgz$/.test(file)) throw new NotFoundException("没有这个安装包");
    const path = resolve(env.CODEX_LINK_PKG_DIR, file);
    if (!existsSync(path)) throw new NotFoundException("没有这个安装包");
    return readFileSync(path);
  }
}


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
import { createHash, randomBytes } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { BadRequestException, ConflictException, ForbiddenException, GoneException, HttpException, Injectable, Logger, NotFoundException, UnauthorizedException, type OnModuleDestroy, type OnModuleInit } from "@nestjs/common";
import { and, asc, eq, gt, inArray, isNull, lt, sql } from "drizzle-orm";
import { cAiChannels, cCodexLinkDevices, cCodexLinkJobs, cCodexLinkPrefs, cCodexLinkTokens, users, type AiChannelOptions, type CCodexLinkDeviceRow, type CCodexLinkJobRow, type CodexLinkJobKind } from "@actiwave/db";
import type {
  CodexLinkConnect, CodexLinkHeartbeatResult, CodexLinkJob, CodexLinkNextInput, CodexLinkPrefs, CodexLinkPrefsPatch, CodexLinkRedeemInput,
  CodexLinkRedeemResult, CodexLinkResultInput, CodexLinkSettings, CodexLinkStatus, CodexLinkTextPayload,
} from "@actiwave/api";
import { db, postgresClient } from "../../infra/db/client";
import { env } from "../../config";
import { DONE_CHANNEL, JOBS_CHANNEL, hasCodexFeature, revokeDevicesOf } from "./devices";

/** 连接器的版本:读包里的 package.json(安装包按这个版本号打) */
export const LINK_VERSION: string = (() => {
  for (const dir of [resolve(process.cwd(), "../../packages/codex-link"), resolve(__dirname, "../../../../../packages/codex-link")]) {
    const file = resolve(dir, "package.json");
    if (existsSync(file)) return (JSON.parse(readFileSync(file, "utf8")) as { version: string }).version;
  }
  return "0.0.0";
})();
/** 低于这个版本的连接器领不到任务(协议不兼容时调高,创作者重新连接一次即可) */
export const MIN_LINK_VERSION = "0.1.0";

const TOKEN_TTL_MS = 10 * 60_000;
/** 最近这么久内有心跳算在线 */
const ONLINE_MS = 90_000;
/** 跑着的任务的租约:连接器每次心跳续一次,过了还没续算电脑断开 */
const LEASE_MS = 90_000;
const HEARTBEAT_SEC = 30;
const POLL_SEC = 25;
const SWEEP_MS = 15_000;
const DEFAULT_OPTIONS: Required<AiChannelOptions> = { textTimeoutSec: 300, imageTimeoutSec: 600, textLanes: 2, imageLanes: 1, offlineWaitSec: 30 };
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

export interface EnqueueInput {
  userId: string;
  kind: CodexLinkJobKind;
  skill: string;
  projectId?: string | null;
  model?: string | null;
  effort?: string | null;
  payload: CodexLinkTextPayload;
}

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
    const [row] = await db.select({ options: cAiChannels.options }).from(cAiChannels).where(eq(cAiChannels.protocol, "creator-local")).limit(1);
    return { ...DEFAULT_OPTIONS, ...(row?.options ?? {}) };
  }

  private async settings(): Promise<CodexLinkSettings> {
    const o = await this.options();
    return { textLanes: o.textLanes, imageLanes: o.imageLanes, heartbeatSec: HEARTBEAT_SEC, pollSec: POLL_SEC, minVersion: MIN_LINK_VERSION, latestVersion: LINK_VERSION };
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
      },
      prefs,
      recommended: { create: { ...RECOMMENDED.create }, assistant: { ...RECOMMENDED.assistant } },
      link: { version: LINK_VERSION, minVersion: MIN_LINK_VERSION },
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
      `请帮我把这台电脑上的 Codex 连接到凌波创作平台(${host}),用于给我自己的作品写文字和出图。`,
      "请在终端里运行下面这条命令(需要 Node.js 20 或更高版本)。它会安装一个后台连接程序,登录电脑后自动运行,只负责把凌波发来的任务交给这台电脑上的 Codex,再把结果送回凌波;它不会运行其他命令,也不会读写我的文件。",
      "",
      command,
      "",
      "运行结束后,请把输出的最后一行原样告诉我。这条命令里的连接口令 10 分钟内有效,只能使用一次。",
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
        codexVersion: input.codexVersion, linkVersion: input.linkVersion, planType: input.planType, models: input.models,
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

  async heartbeat(device: CCodexLinkDeviceRow, input: { codexVersion?: string; linkVersion?: string; planType?: string | null; models?: CCodexLinkDeviceRow["models"]; running: string[] }): Promise<CodexLinkHeartbeatResult> {
    const now = new Date();
    await db.update(cCodexLinkDevices).set({
      lastSeenAt: now,
      ...(input.codexVersion !== undefined ? { codexVersion: input.codexVersion } : {}),
      ...(input.linkVersion !== undefined ? { linkVersion: input.linkVersion } : {}),
      ...(input.planType !== undefined ? { planType: input.planType } : {}),
      ...(input.models !== undefined ? { models: input.models } : {}),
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
    const rows = await db.execute<{ id: string }>(sql`
      update ${cCodexLinkJobs} set status = 'running', device_id = ${device.id}, claimed_at = now(), lease_until = now() + ${`${LEASE_MS} milliseconds`}::interval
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
    return { id: job.id, kind: job.kind, model: job.model, effort: job.effort, payload: job.payload as CodexLinkTextPayload, deadlineAt: iso(job.deadlineAt) };
  }

  async submit(device: CCodexLinkDeviceRow, jobId: string, input: CodexLinkResultInput): Promise<{ ok: true }> {
    const [job] = await db.select().from(cCodexLinkJobs).where(eq(cCodexLinkJobs.id, jobId));
    if (!job || job.userId !== device.userId) throw new NotFoundException("任务不存在");
    if (job.status !== "running" || job.deviceId !== device.id) throw new ConflictException("任务已经结束或交给了别的电脑,结果不再收");
    const now = new Date();
    const set = input.ok
      ? { status: "done" as const, result: { text: input.text, model: input.model, effort: input.effort, usage: input.usage, ms: input.ms }, error: null, errorCode: null }
      : { status: "failed" as const, error: input.message, errorCode: input.code };
    const done = await db.update(cCodexLinkJobs).set({ ...set, finishedAt: now, leaseUntil: null })
      .where(and(eq(cCodexLinkJobs.id, jobId), eq(cCodexLinkJobs.status, "running"))).returning({ id: cCodexLinkJobs.id });
    if (!done.length) throw new ConflictException("任务已经结束,结果不再收");
    await db.execute(sql`select pg_notify(${DONE_CHANNEL}, ${jobId})`);
    return { ok: true };
  }

  /** 连接器卸载时注销自己 */
  async unregister(device: CCodexLinkDeviceRow): Promise<{ ok: true }> {
    await db.transaction((tx) => revokeDevicesOf(tx, [device.userId], "user"));
    return { ok: true };
  }

  // ---------- 平台内部:排任务、等结果(第二期起文字技能和小秘书用) ----------

  /** 这位用户现在有没有在线的电脑 */
  async online(userId: string): Promise<CCodexLinkDeviceRow | null> {
    const device = await this.activeDevice(userId);
    return device && Date.now() - device.lastSeenAt.getTime() < ONLINE_MS ? device : null;
  }

  async enqueue(input: EnqueueInput): Promise<string> {
    const o = await this.options();
    const online = await this.online(input.userId);
    const timeoutSec = input.kind === "image" ? o.imageTimeoutSec : o.textTimeoutSec;
    // 电脑不在线:只在队列里等一小会儿(连接器可能正在重连),过了就算失败
    const deadlineAt = new Date(Date.now() + (online ? timeoutSec : Math.min(timeoutSec, o.offlineWaitSec)) * 1000);
    const [job] = await db.insert(cCodexLinkJobs).values({
      userId: input.userId, kind: input.kind, skill: input.skill, projectId: input.projectId ?? null,
      model: input.model ?? null, effort: input.effort ?? null, payload: input.payload, deadlineAt,
    }).returning({ id: cCodexLinkJobs.id });
    await db.execute(sql`select pg_notify(${JOBS_CHANNEL}, ${input.userId})`);
    return job!.id;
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
    if (rows.length) await db.execute(sql`select pg_notify(${DONE_CHANNEL}, ${jobId})`);
  }

  private async expire(ids: string[]): Promise<void> {
    if (!ids.length) return;
    const rows = await db.update(cCodexLinkJobs).set({ status: "expired", errorCode: "timeout", finishedAt: new Date(), leaseUntil: null,
      error: sql`case when ${cCodexLinkJobs.status} = 'queued' then '电脑没有连上,任务没有送出去' else 'Codex 没有在规定时间内完成' end` })
      .where(and(inArray(cCodexLinkJobs.id, ids), inArray(cCodexLinkJobs.status, ["queued", "running"]))).returning({ id: cCodexLinkJobs.id });
    for (const r of rows) await db.execute(sql`select pg_notify(${DONE_CHANNEL}, ${r.id})`);
  }

  /** 定时清理:过了期限的任务算过期;租约过了还没续的(连接器断了)算失败 */
  async sweep(): Promise<void> {
    const now = new Date();
    const late = await db.select({ id: cCodexLinkJobs.id }).from(cCodexLinkJobs)
      .where(and(inArray(cCodexLinkJobs.status, ["queued", "running"]), lt(cCodexLinkJobs.deadlineAt, now))).orderBy(asc(cCodexLinkJobs.createdAt)).limit(500);
    await this.expire(late.map((r) => r.id));
    const lost = await db.update(cCodexLinkJobs).set({ status: "failed", errorCode: "offline", error: "电脑在任务进行中断开了", finishedAt: now, leaseUntil: null })
      .where(and(eq(cCodexLinkJobs.status, "running"), lt(cCodexLinkJobs.leaseUntil, now), gt(cCodexLinkJobs.deadlineAt, now)))
      .returning({ id: cCodexLinkJobs.id });
    for (const r of lost) await db.execute(sql`select pg_notify(${DONE_CHANNEL}, ${r.id})`);
  }

  /** 安装包文件(npm pack 的结果,镜像构建时放进 CODEX_LINK_PKG_DIR) */
  packageFile(file: string): Buffer {
    if (!/^codex-link-\d+\.\d+\.\d+\.tgz$/.test(file)) throw new NotFoundException("没有这个安装包");
    const path = resolve(env.CODEX_LINK_PKG_DIR, file);
    if (!existsSync(path)) throw new NotFoundException("没有这个安装包");
    return readFileSync(path);
  }
}


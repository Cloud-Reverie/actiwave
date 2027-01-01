/**
 * 分镜操作服务(ADR-080):浏览器的自动保存、AI 写提示词落库、AI 小秘书用的是同一个方法。
 * - 在调用方已经开着的事务里执行;提交还是回滚由开事务的一方决定。
 * - 在最新内容上按顺序重放:旧值对得上才应用;一个操作一个结局(应用了 / 冲突带上现在的值 / 被拒绝带上规则),不会只做一半。
 * - 当场拒绝的只有:形状不对、字段没登记、目标不在了、端口容量、所属章节不存在、这次操作新接上的素材不属于本作品或不可用。
 *   @ 引用、题卡人物、选择的锚点和跳转目标、变量这些进问题清单(canvas-model 的 shotIssues),不拦保存。
 * - 内容真的变了才写库、版本号加一;写之前按规则留恢复点。
 */
import { BadRequestException, NotFoundException, UnprocessableEntityException } from "@nestjs/common";
import { and, eq, inArray } from "drizzle-orm";
import { applyOp, jsonEqual, newAssetIds, parseShotDoc, shotAssetUses, splitShotDoc, type AssetUse, type OpOutcome, type ShotDoc, type ShotOp } from "@actiwave/canvas-model";
import { Shot } from "@actiwave/dsl";
import { cAssets } from "@actiwave/db";
import { hydrateAssetFiles } from "@actiwave/db/files";
import { imageUsable, type ImageRowLike } from "../assets/usable-image";
import { readChapters } from "./chapters";
import type { ProjectsRepository } from "./projects.repository";

/** 恢复点的来由:idle = 距离上一次改动超过 30 分钟后的第一次改动;assistant = 小秘书应用或撤销之前;import = 导入剧本之前;restore = 恢复之前 */
export type RestoreReason = "idle" | "assistant" | "import" | "restore";

export interface ApplyShotOpsInput {
  projectId: string;
  slug: string;
  /** 谁改的(恢复点记下) */
  userId: string;
  ops: readonly ShotOp[];
  /**
   * 什么时候先留恢复点:idle = 距离上一次改动超过 30 分钟才留(网页保存、AI 写提示词);
   * assistant = 只要这次有改动就先留一个(小秘书应用或撤销)
   */
  restorePoint: "idle" | "assistant";
}

export interface ApplyShotOpsResult {
  revision: number;
  /** 剧本加画布板 */
  shot: ShotDoc;
  outcomes: OpOutcome[];
  changed: boolean;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** 读分镜内容:读不过校验就整个拒绝,什么都不改(前置步骤之后库里不该有这样的分镜) */
export function readShotContent(slug: string, raw: unknown): Shot {
  const parsed = Shot.safeParse(raw);
  if (parsed.success) return parsed.data;
  const at = parsed.error.issues.slice(0, 3).map((i) => i.path.join(".") || "(根)").join("、");
  throw new UnprocessableEntityException(`分镜「${slug}」的内容读不过校验(${at}),没有做任何改动;请联系管理员处理`);
}

/** 读剧本加画布板:任何一边读不过(或画布板引用了剧本里没有的拍)就整个拒绝,什么都不改 */
export function readShotDoc(slug: string, raw: { doc: unknown; board: unknown }): ShotDoc {
  const shot = readShotContent(slug, raw.doc);
  const parsed = parseShotDoc({ ...shot, board: raw.board });
  if (parsed.success) return parsed.data;
  throw new UnprocessableEntityException(`分镜「${slug}」的画布板读不过校验(${parsed.path}:${parsed.message}),没有做任何改动;请联系管理员处理`);
}

type AssetRow = ImageRowLike & { id: string };

/**
 * 素材在这个位置能不能用:拍的视频和待机片段要已就绪、在素材库里的视频(拍的视频生成好就在,ADR-094);配音要已就绪的音频;配乐要已就绪、已采纳的音频(早期作品有用视频封装音频的);
 * 画布板上的图和生成时取图同一条规则(已就绪的单张图或已采纳的图组,见 usable-image.ts);画布板上的视频要已就绪的视频
 */
export function usable(row: AssetRow | undefined, use: AssetUse): boolean {
  if (!row || row.status !== "ready") return false;
  switch (use) {
    case "video": return row.kind === "video" && row.adopted;
    case "voice": return row.kind === "audio";
    case "bgm": return (row.kind === "audio" || row.kind === "video") && row.adopted;
    case "sound": return row.kind === "audio" && row.adopted;
    case "image": return imageUsable(row);
    case "boardVideo": return row.kind === "video";
  }
}

const USE_LABEL: Record<AssetUse, string> = {
  video: "需要本作品素材库里已就绪的视频",
  voice: "需要本作品已就绪的配音",
  bgm: "需要本作品素材库里已就绪的音频",
  sound: "需要本作品素材库里已就绪的音频",
  image: "需要本作品已就绪的图片",
  boardVideo: "需要本作品已就绪的视频",
};

export async function applyShotOps(repo: ProjectsRepository, input: ApplyShotOpsInput): Promise<ApplyShotOpsResult> {
  if (!repo.inTransaction) throw new Error("applyShotOps 必须在调用方的事务里执行");
  const { projectId, slug, ops } = input;
  const row = await repo.lockShotRow(projectId, slug);
  if (!row) throw new NotFoundException("分镜不存在(或不属于你)");
  const before = readShotDoc(slug, row);

  const project = await repo.findById(projectId);
  if (!project) throw new NotFoundException("作品不存在(或不属于你)");
  const chapterIds = new Set((readChapters(project.chapters) ?? []).map((c) => c.id));

  // 这批操作新接上的素材,一次查完
  const wanted = [...new Set(ops.flatMap((op) => newAssetIds(op)))];
  const valid = wanted.filter((x) => UUID.test(x));
  const assets = new Map<string, AssetRow>();
  if (valid.length > 0) {
    const rows = await hydrateAssetFiles(repo.conn, await repo.conn
      .select({ id: cAssets.id, kind: cAssets.kind, status: cAssets.status, adopted: cAssets.adopted, storageKey: cAssets.storageKey, provenance: cAssets.provenance })
      .from(cAssets)
      .where(and(inArray(cAssets.id, valid), eq(cAssets.projectId, projectId))));
    for (const r of rows) assets.set(r.id, r);
  }

  let current = before;
  const outcomes: OpOutcome[] = [];
  for (const op of ops) {
    const r = applyOp(current, op, { chapterIds });
    if (r.outcome.status !== "applied" || r.shot === current) {
      outcomes.push(r.outcome);
      continue;
    }
    const fresh = new Set(newAssetIds(op));
    const bad = fresh.size > 0 ? shotAssetUses(r.shot).find((u) => fresh.has(u.assetId) && !usable(assets.get(u.assetId), u.use)) : undefined;
    if (bad) {
      outcomes.push({ status: "rejected", rule: "asset", message: `${bad.at}:素材不存在、不属于本作品或不可用(${USE_LABEL[bad.use]})` });
      continue;
    }
    outcomes.push(r.outcome);
    current = r.shot;
  }

  if (current === before || jsonEqual(current, before)) {
    return { revision: row.revision, shot: before, outcomes, changed: false };
  }

  if (input.restorePoint === "assistant" || row.idle) {
    const { shot, board } = splitShotDoc(before);
    await repo.insertRestorePoint(projectId, slug, {
      revision: row.revision,
      content: shot,
      board,
      reason: input.restorePoint === "assistant" ? "assistant" : "idle",
      userId: input.userId,
    });
  }
  const revision = await repo.writeShotContent(projectId, slug, splitShotDoc(current), row.revision);
  return { revision, shot: current, outcomes, changed: true };
}

/** 批次号已经用在另一个分镜上:网页的 bug,不是重发 */
export function batchElsewhere(): never {
  throw new BadRequestException("这个批次号已经用在另一个分镜上了");
}

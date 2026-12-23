/**
 * 作品主题 AI 生成与我的预设(ADR-053 T7)。
 * - 生成:组装作品上下文(简介、画风、剧情线、结局、封面与场景图)→ skill work.theme(结构化输出)
 *   → @actiwave/theme 归一、推导、修正 → 至多 3 套建议。预算预占由 runSkillOnce 的计量 provider 负责。
 * - 附图:站内存储的图读字节传 base64(单张上限 IMAGE_MAX_BYTES,超限跳过);外部 https 地址直接传 URL。
 */
import { BadGatewayException, BadRequestException, ConflictException, HttpException, Injectable, NotFoundException, ServiceUnavailableException, UnprocessableEntityException } from "@nestjs/common";
import { and, count, desc, eq } from "drizzle-orm";
import { cThemePresets } from "@actiwave/db";
import { AnthropicRefusalError, type ImageSource } from "@actiwave/llm";
import { AI_THEME_DIRECTIONS, AI_THEME_DIRECTION_LABELS, AiThemeOutputSchema, normalizeTheme, ornamentIssue, suggestionsFromOutput, themeCatalogText } from "@actiwave/theme";
import { THEME_PRESET_LIMIT, type ThemeGenerateResult, type ThemePresetItem } from "@actiwave/api";
import type { PlayBundle } from "@actiwave/runtime-core";
import { db } from "../../infra/db/client";
import { storage } from "../../infra/storage";
import { log } from "../../common/log";
import type { AuthUser } from "../../common/decorators/current-user.decorator";
import { LlmService } from "../llm/llm.service";
import { ProjectsService } from "../projects/projects.service";

/** Anthropic 单张 base64 上限 5MB,编码膨胀 4/3,原始字节留余量 */
export const IMAGE_MAX_BYTES = 3_500_000;
const SCENE_IMAGES = 3;
const MEDIA_TYPES: Record<string, Extract<ImageSource, { kind: "base64" }>["mediaType"]> = {
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  webp: "image/webp",
  gif: "image/gif",
};

/** 作品 → skill 输入(文字部分) */
export function themeSkillInput(bundle: PlayBundle, extra: { feeling?: string; basePalette?: string[]; stylePrompt?: string }) {
  const endings = new Set<string>();
  for (const line of bundle.storylines) {
    for (const n of line.graph.nodes) {
      if (n.kind !== "ending") continue;
      const title = bundle.shots[n.shot]?.title;
      if (title) endings.add(title);
    }
  }
  return {
    title: bundle.meta.title,
    synopsis: bundle.meta.synopsis ?? "",
    stylePrompt: extra.stylePrompt ?? "",
    storylines: bundle.storylines.map((s) => s.title).filter(Boolean),
    endings: [...endings].slice(0, 12),
    feeling: extra.feeling ?? "",
    basePalette: extra.basePalette ?? [],
    catalog: themeCatalogText(),
  };
}

/** 封面 + 至多 3 张场景图的地址(场景卡主图优先,其次分镜缩略图),去重 */
export function themeImageUrls(bundle: PlayBundle): string[] {
  const cover = bundle.meta.coverUrl;
  const scenes = [
    ...bundle.codex.filter((e) => e.type === "scene").map((e) => e.portraitUrl),
    ...Object.values(bundle.shots).map((s) => s.thumbUrl),
  ].filter((u): u is string => !!u && u !== cover);
  return [...(cover ? [cover] : []), ...[...new Set(scenes)].slice(0, SCENE_IMAGES)];
}

/** 地址 → 模型可用的图片;读不到、太大、格式不支持时返回 null(跳过,不阻塞生成) */
export async function imageSourceOf(url: string): Promise<ImageSource | null> {
  const prefix = storage.publicUrl("");
  if (url.startsWith(prefix)) {
    const key = decodeURIComponent(url.slice(prefix.length).split("?")[0]!);
    const ext = key.split(".").pop()?.toLowerCase() ?? "";
    const mediaType = MEDIA_TYPES[ext];
    if (!mediaType) return null;
    try {
      const { size } = await storage.stat(key);
      if (size > IMAGE_MAX_BYTES) return null;
      return { kind: "base64", mediaType, data: Buffer.from(await storage.get(key)).toString("base64") };
    } catch {
      return null;
    }
  }
  return /^https:\/\//.test(url) ? { kind: "url", url } : null;
}

@Injectable()
export class ThemesService {
  constructor(
    private readonly llm: LlmService,
    private readonly projects: ProjectsService,
  ) {}

  async generate(
    user: AuthUser,
    projectId: string,
    input: { feeling?: string; basePalette?: string[]; useImages: boolean },
  ): Promise<ThemeGenerateResult> {
    // 归属校验(非本人作品 404);画风取作品配置。草稿还组装不出发布包(如尚无剧情线)时只用文字信息
    const context = await this.llm.ownedProjectContext(user, projectId);
    const bundle = await this.projects.playdata(user, projectId).catch((err: unknown) => {
      if (!(err instanceof BadRequestException)) throw err;
      const draft: PlayBundle = { schemaVersion: 1, meta: { title: context.title, synopsis: context.synopsis ?? undefined }, variables: [], codex: [], storylines: [], shots: {} };
      return draft;
    });
    const images = input.useImages
      ? (await Promise.all(themeImageUrls(bundle).map(imageSourceOf))).filter((x): x is ImageSource => !!x)
      : [];
    const release = await this.llm.textSlot("work.theme", { userId: user.id }).catch((err: unknown) => {
      throw new HttpException(err instanceof Error ? err.message : "生成并发已达上限", 429);
    });
    try {
      // 三个方向并行各写一套(P-93):推理型模型一次写三套会被输出上限截断;耗时约等于一次调用,某个方向失败不影响其余
      const base = { ...themeSkillInput(bundle, { ...input, stylePrompt: context.stylePrompt ?? "" }), images };
      const runs = await Promise.allSettled(
        AI_THEME_DIRECTIONS.map((direction) =>
          this.llm.runSkillOnce("work.theme", { ...base, direction }, { userId: user.id, projectId, schema: AiThemeOutputSchema }),
        ),
      );
      const ok = runs.flatMap((r) => (r.status === "fulfilled" ? [r.value] : []));
      const failed = runs.flatMap((r) => (r.status === "rejected" ? [r.reason as unknown] : []));
      if (!ok.length) throw failed[0];
      for (const err of failed) log.warn(`work.theme 一个方向失败,其余照常返回: ${err instanceof Error ? err.message : String(err)}`, { projectId });
      // 三个方向各自起名,撞名时后面的带上方向的短名:重名的候选会被当成同一套丢掉,创作者付了三次只看到两套
      const names = new Set<string>();
      const candidates = runs.flatMap((r, i) => {
        const c = r.status === "fulfilled" ? r.value.data.candidates[0] : undefined;
        if (!c) return [];
        const name = c.name && names.has(c.name) ? `${c.name}·${AI_THEME_DIRECTION_LABELS[i]}` : c.name;
        if (name) names.add(name);
        return [{ ...c, name }];
      });
      const suggestions = suggestionsFromOutput({ candidates });
      if (!suggestions.length) throw new BadGatewayException("AI 没有给出可用的主题,请重试");
      return { suggestions, imagesUsed: ok.some((r) => r.imagesUsed) };
    } catch (err) {
      if (err instanceof NotFoundException) throw new ServiceUnavailableException("AI 主题生成暂未开放(管理员尚未配置模型),可以先从预设开始");
      if (err instanceof HttpException) throw err;
      if (err instanceof AnthropicRefusalError) throw new UnprocessableEntityException("模型拒绝了这次请求,请调整「想要的感觉」后重试");
      log.warn(`work.theme 生成失败: ${err instanceof Error ? err.message : String(err)}`, { projectId });
      throw new BadGatewayException("AI 主题生成失败,请稍后重试");
    } finally {
      release();
    }
  }

  async listPresets(user: AuthUser): Promise<{ items: ThemePresetItem[] }> {
    const rows = await db
      .select()
      .from(cThemePresets)
      .where(eq(cThemePresets.ownerId, user.id))
      .orderBy(desc(cThemePresets.createdAt));
    return { items: rows.map(toItem) };
  }

  async createPreset(user: AuthUser, input: { name: string; theme: Record<string, unknown> }): Promise<ThemePresetItem> {
    const issue = ornamentIssue(input.theme);
    if (issue) throw new BadRequestException(`theme.ornament: ${issue}`);
    const [{ n } = { n: 0 }] = await db.select({ n: count() }).from(cThemePresets).where(eq(cThemePresets.ownerId, user.id));
    if (n >= THEME_PRESET_LIMIT) throw new ConflictException(`预设已达上限(${THEME_PRESET_LIMIT}),请先删除不用的`);
    // 存为预设即成为作者自定义:来源记 custom,名称以预设名为准
    const theme = { ...normalizeTheme(input.theme), name: input.name, source: "custom" as const };
    delete (theme as { preset?: string }).preset;
    const [row] = await db.insert(cThemePresets).values({ ownerId: user.id, name: input.name, theme }).returning();
    return toItem(row!);
  }

  async deletePreset(user: AuthUser, presetId: string): Promise<{ ok: boolean }> {
    const rows = await db
      .delete(cThemePresets)
      .where(and(eq(cThemePresets.id, presetId), eq(cThemePresets.ownerId, user.id)))
      .returning({ id: cThemePresets.id });
    if (!rows.length) throw new NotFoundException("预设不存在");
    return { ok: true };
  }
}

function toItem(row: typeof cThemePresets.$inferSelect): ThemePresetItem {
  return { id: row.id, name: row.name, theme: normalizeTheme(row.theme), createdAt: row.createdAt.toISOString() };
}

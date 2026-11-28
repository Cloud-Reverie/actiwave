import { Chapter } from "@actiwave/dsl";
import { z } from "zod";

/**
 * 章节(ADR-064)在服务端的读取与资产收集:c_projects.chapters 只经修改作品接口校验后写入,
 * 读出仍按 schema 解析;解析不过或空列表都当作没有章节。
 */
const Chapters = z.array(Chapter);

export function readChapters(raw: unknown): Chapter[] | null {
  if (raw === null || raw === undefined) return null;
  const parsed = Chapters.safeParse(raw);
  return parsed.success && parsed.data.length > 0 ? parsed.data : null;
}

/** 章节引用的图片(卷首图、画卷背景横竖版) */
export function chapterImageIds(chapters: readonly Chapter[] | null | undefined): string[] {
  return (chapters ?? []).flatMap((c) => [
    ...(c.cover ? [c.cover.assetId] : []),
    ...(c.backdrop ? [c.backdrop.landscape.assetId, ...(c.backdrop.portrait ? [c.backdrop.portrait.assetId] : [])] : []),
  ]);
}

/** 章节结算评语的配音 */
export function chapterVoiceIds(chapters: readonly Chapter[] | null | undefined): string[] {
  return (chapters ?? []).flatMap((c) => (c.recap?.quotes ?? []).flatMap((q) => (q.voice ? [q.voice.asset.assetId] : [])));
}

import { z } from "zod";
import type { PlayBundle } from "@actiwave/runtime-core";
import { defineEndpoint, type EndpointDef } from "./common";

/**
 * 消费域契约(ADR-028):/api/works*——全部匿名(@Public),作品发现与播放。
 * 状态语义:offline 一律 404;unlisted 直链可玩(不进列表);private 一律 404。
 */

export const WorksListItemSchema = z.object({
  id: z.uuid(),
  title: z.string(),
  synopsis: z.string().nullable(),
  coverUrl: z.string().nullable(),
  author: z.object({ id: z.uuid(), nickname: z.string() }),
  latestVersion: z.number().int(),
  publishedAt: z.string(), // 最新版本发布时间(ISO)
});
export type WorksListItem = z.infer<typeof WorksListItemSchema>;

export const WorksDetailSchema = WorksListItemSchema.extend({
  premise: z.string(),
});
export type WorksDetail = z.infer<typeof WorksDetailSchema>;

/** PlayBundle 响应(运行时播放数据;形状权威源=runtime-core,契约层只透传类型) */
const PlayBundleResponse: z.ZodType<PlayBundle> = z.custom<PlayBundle>();

export const worksListEndpoint = defineEndpoint({
  method: "GET",
  path: "/api/works",
  summary: "公开作品列表(published+public;消费端首页 SSR)",
  tag: "消费端",
  auth: false,
  query: z.object({
    cursor: z.string().optional(), // 不透明游标(偏移量 base36)
    limit: z.coerce.number().int().min(1).max(50).default(12),
  }),
  response: z.object({
    items: z.array(WorksListItemSchema),
    nextCursor: z.string().nullable(),
  }),
  successStatus: 200,
});

export const worksDetailEndpoint = defineEndpoint({
  method: "GET",
  path: "/api/works/{id}",
  summary: "作品详情(未发布/offline/private 一律 404;unlisted 直链可访问)",
  tag: "消费端",
  auth: false,
  params: { id: z.uuid() },
  response: WorksDetailSchema,
  successStatus: 200,
  extraErrors: { 404: "作品不存在或未公开" },
});

/** bundle 信封:带版本号(玩家存档按版本隔离,发布新版=开新档) */
export const WorksBundleEnvelopeSchema = z.object({
  version: z.number().int(),
  bundle: PlayBundleResponse,
});
export type WorksBundleEnvelope = z.infer<typeof WorksBundleEnvelopeSchema>;

export const worksBundleEndpoint = defineEndpoint({
  method: "GET",
  path: "/api/works/{id}/versions/{version}/bundle",
  summary: "播放数据(发布快照,不可变;version=latest 取最新)",
  tag: "消费端",
  auth: false,
  params: { id: z.uuid(), version: z.string() },
  response: WorksBundleEnvelopeSchema,
  successStatus: 200,
  extraErrors: { 404: "作品不存在/未发布/版本不存在" },
});

export const worksEndpoints: EndpointDef[] = [worksListEndpoint, worksDetailEndpoint, worksBundleEndpoint];

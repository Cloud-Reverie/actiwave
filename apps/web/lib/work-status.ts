/**
 * 作品状态与可见范围的统一叫法(UI 巡检 2026-12):
 * 状态全站只用「草稿 / 已发布 / 已下线」;可见范围只在已发布时直接显示,
 * 没发布(草稿、已下线)时写成「发布后公开」这类说法,免得让人以为现在就能被看到。
 */

export type WorkStatus = "draft" | "published" | "offline";
export type WorkVisibility = "private" | "unlisted" | "public";

export const WORK_STATUS_LABELS: Record<WorkStatus, string> = {
  draft: "草稿",
  published: "已发布",
  offline: "已下线",
};

export const WORK_VISIBILITY_LABELS: Record<WorkVisibility, string> = {
  private: "仅自己可见",
  unlisted: "链接可见",
  public: "公开",
};

/** 卡片/列表上的可见范围:没发布时加「发布后」前缀(仅自己可见不加,本来就只有自己) */
export function visibilityText(status: string, visibility: WorkVisibility): string {
  const label = WORK_VISIBILITY_LABELS[visibility];
  if (status === "published" || visibility === "private") return label;
  return `发布后${label}`;
}

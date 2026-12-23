/**
 * 「画面与视频」页的判断(ADR-094):每一拍做到哪儿、卡片上写什么、点数不够时先做哪几拍。
 * 有没有画面、视频,口径和试玩、发布一致:视频看玩家看到的那段(playing),首帧看首帧口上的图(frameUrl)。
 */
import type { BoardBatchSummaryItem, FrameWallItem, FrameWallShot } from "@actiwave/api";
import { MENTION_RE } from "@actiwave/dsl";

export type MediaStage = "missing" | "framed" | "filmed";
export type MediaTab = "all" | MediaStage;

export const MEDIA_TABS: ReadonlyArray<{ key: MediaTab; label: string }> = [
  { key: "all", label: "全部" },
  { key: "missing", label: "缺首帧" },
  { key: "framed", label: "首帧好了" },
  { key: "filmed", label: "视频好了" },
];

const pending = (s: string | undefined) => s === "pending" || s === "generating";

export const beatKey = (i: { shotId: string; beatId: string }) => `${i.shotId}/${i.beatId}`;

export function mediaStage(i: FrameWallItem): MediaStage {
  if (i.playing) return "filmed";
  return i.frameUrl ? "framed" : "missing";
}

export const frameBusy = (i: FrameWallItem) => i.candidates.some((c) => pending(c.status));
export const videoBusy = (i: FrameWallItem) => pending(i.video?.status);

/** 首帧口上挑中的那张(AI 出的才有) */
export const pickedId = (i: FrameWallItem) => (i.first.kind === "ai" ? i.first.picked?.assetId : undefined);

/** 又出了一轮,用着的还是上一轮的那张:要不要换,等创作者挑 */
export const hasNewRound = (i: FrameWallItem) =>
  i.first.kind === "ai" && Boolean(pickedId(i)) && i.candidates.some((c) => c.status === "ready") && !i.candidates.some((c) => c.id === pickedId(i));

/** 能出首帧:首帧口空着,或接的是 AI 图片节点,并且没在出图 */
export const canFrame = (i: FrameWallItem) => (i.first.kind === "none" || i.first.kind === "ai") && !frameBusy(i);
/** 能做视频:有首帧(或者已经有视频,要重做),没有正在做的视频 */
export const canVideo = (i: FrameWallItem) => (i.frameUrl !== null || i.playing !== null) && !videoBusy(i);

export type ChipTone = "green" | "blue" | "grey" | "amber" | "red";

/** 卡片右上角的状态 */
export function mediaChip(i: FrameWallItem): { label: string; tone: ChipTone } {
  if (videoBusy(i)) return { label: "正在做视频", tone: "amber" };
  if (frameBusy(i)) return { label: "正在出图", tone: "amber" };
  // 有画面能用时,上一次没做成只在卡片里写一行,不盖住「首帧好了」「视频好了」
  const stage = mediaStage(i);
  if (stage === "filmed") return { label: "视频好了", tone: "green" };
  if (stage === "framed") return { label: "首帧好了", tone: "blue" };
  if (i.candidates.length > 0 && i.candidates.every((c) => c.status === "failed")) return { label: "没出成", tone: "red" };
  return { label: "缺首帧", tone: "grey" };
}

/** 最近一次没做成的原因(后来又做成了就不提) */
export function mediaError(i: FrameWallItem): string | null {
  if (i.video?.status === "failed") return `视频没做成：${i.video.error ?? "原因不明，再试一次"}`;
  if (i.candidates.length > 0 && i.candidates.every((c) => c.status === "failed")) return `首帧没出成：${i.candidates[0]!.error ?? "原因不明，再试一次"}`;
  return null;
}

/** 给人读的内容:「@陈默 抬头」写成「陈默抬头」(去掉引用记号,汉字和标点前为引用留的空格也去掉) */
export const readableText = (text: string) => text.replace(new RegExp(`${MENTION_RE.source}(?: +(?=[\\p{Script=Han}\\p{P}]))?`, "gu"), "$1");

/** 这一镜在故事里从哪儿走到这里。order 是各镜在页面上的顺序(第几镜) */
export function shotLeadText(shot: FrameWallShot, order: ReadonlyMap<string, number>): string {
  const lead = shot.lead;
  if (!lead) return "还没接进故事";
  if (lead.start) return "故事开头";
  if (lead.ending) return "结局";
  const parts: string[] = [];
  if (lead.choices.length > 2) parts.push(`有 ${lead.choices.length} 个选项到这里`);
  else if (lead.choices.length > 0) parts.push(`选${lead.choices.map((c) => `「${c.label}」`).join("或")}到这里`);
  const after = lead.after.map((id) => order.get(id)).filter((n): n is number => n !== undefined).sort((a, b) => a - b);
  if (after.length > 0) {
    const mine = order.get(shot.shotId);
    parts.push(after.length === 1 && after[0] === (mine ?? 0) - 1 ? "接着上一镜" : `接着第 ${after.join("、")} 镜`);
  }
  return parts.join("，") || "还没接进故事";
}

/** 点数不够一次做完时先做哪几拍:按剧情顺序从头数,数到第一拍不够为止 */
export function affordableLead(going: readonly BoardBatchSummaryItem[]): BoardBatchSummaryItem[] {
  const stop = going.findIndex((x) => !x.pool && !x.local && x.estimateMpt !== null);
  return stop < 0 ? [...going] : going.slice(0, stop);
}

/** 下次发点数是什么时候:「明天」「今天 20:00」「12 月 30 日」 */
export function resetDay(iso: string | null | undefined, now = new Date()): string | null {
  if (!iso) return null;
  const at = new Date(iso);
  if (Number.isNaN(at.getTime())) return null;
  const day = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  const days = Math.round((day(at) - day(now)) / 86_400_000);
  if (days <= 0) return `今天 ${String(at.getHours()).padStart(2, "0")}:${String(at.getMinutes()).padStart(2, "0")}`;
  return days === 1 ? "明天" : `${at.getMonth() + 1} 月 ${at.getDate()} 日`;
}

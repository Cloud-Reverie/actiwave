/** 小秘书对话记录(审计,ADR-090)的显示文字 */
import type { AssistantAuditRun, AssistantRunStatus } from "@actiwave/api";

export const RUN_STATUS_LABEL: Record<AssistantRunStatus, string> = {
  queued: "排队中",
  running: "进行中",
  waiting: "等确认",
  completed: "已结束",
  cancelled: "已停止",
  failed: "出错",
  interrupted: "被打断",
};

/** 状态圆点的颜色(.ai-status 的修饰类) */
export const RUN_STATUS_TONE: Record<AssistantRunStatus, string> = {
  queued: "run",
  running: "run",
  waiting: "warn",
  completed: "ok",
  cancelled: "off",
  failed: "bad",
  interrupted: "warn",
};

/** 结束原因(运行记录的 stop_reason) */
const STOP_LABEL: Record<string, string> = {
  completed: "答完",
  ended: "答完",
  ask_user: "等创作者回答",
  confirm: "等确认卡",
  max_steps: "到了步数上限",
  cost_limit: "到了费用上限",
  repeat_error: "同一个错误连续出现",
  length: "输出太长被截断",
  context_full: "对话太长装不下",
  action_done: "确认卡执行完",
  action_partial: "确认卡执行了一部分",
  declined: "取消了确认卡",
  cancelled: "创作者停止",
  failed: "出错",
  interrupted: "被打断",
};
export const stopLabel = (reason: string | null) => (reason ? STOP_LABEL[reason] ?? reason : null);

const MEDIA_LABEL = { frame: "首帧", video: "视频", voice: "配音", anchor: "定妆照", imageset: "设定图" } as const;

/** 这一轮做的是什么:用户说的话;确认卡执行的一轮写卡的种类;接着跑的一轮写「接着跑」 */
export function askOf(r: Pick<AssistantAuditRun, "ask" | "action">): { text: string; dim: boolean } {
  if (r.ask) return { text: r.ask, dim: false };
  if (r.action?.kind === "l10n_translate") return { text: `确认卡:补翻译文${r.action.lang ? `(${r.action.lang})` : ""}`, dim: true };
  if (r.action?.kind === "prompts_write") return { text: "确认卡:批量写视频提示词", dim: true };
  if (r.action?.kind === "media_generate") return { text: `确认卡:生成${r.action.media ? MEDIA_LABEL[r.action.media] : "媒体"}`, dim: true };
  return { text: "接着跑", dim: true };
}

/** 「12 秒」「3 分 5 秒」 */
export function duration(from: string, to: string | null): string {
  if (!to) return "未结束";
  const s = Math.max(0, Math.round((new Date(to).getTime() - new Date(from).getTime()) / 1000));
  if (s < 60) return `${s} 秒`;
  const m = Math.floor(s / 60);
  return m < 60 ? `${m} 分 ${s % 60} 秒` : `${Math.floor(m / 60)} 小时 ${m % 60} 分`;
}

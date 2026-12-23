import type { CreatorJoin } from "@actiwave/api";
import { env } from "../../config";

/** 自助开通创作者现在怎么走(邀请码由环境变量配置,ADR-045):null = 开放,[] = 关闭,否则要邀请码 */
export function creatorJoinMode(allowedCodes: readonly string[] | null = env.CREATOR_INVITE_CODES): CreatorJoin["mode"] {
  return allowedCodes === null ? "open" : allowedCodes.length > 0 ? "code" : "closed";
}

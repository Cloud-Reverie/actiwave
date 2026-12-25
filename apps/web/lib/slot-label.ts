import { CODEX_IMAGE_SLOTS } from "@actiwave/dsl";

/** 设定图是哪一张(定妆照、头像、定场图……)的中文名;不认识的显示原名 */
export function slotLabel(slot: string): string {
  return Object.values(CODEX_IMAGE_SLOTS).flat().find((s) => s.slot === slot)?.label ?? slot;
}

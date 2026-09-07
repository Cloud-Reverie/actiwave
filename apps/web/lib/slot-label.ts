import { VISUAL_SLOT_TEMPLATES } from "@actiwave/dsl";

/** 槽位中文名(ADR-021 类型模板词表;自定义槽位显示原名)。任务页/资产库/实体卡编辑共用 */
export function slotLabel(slot: string): string {
  for (const group of Object.values(VISUAL_SLOT_TEMPLATES)) {
    const hit = group.find((t) => t.slot === slot);
    if (hit) return hit.label;
  }
  return slot;
}

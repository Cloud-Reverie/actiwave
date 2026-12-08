/** 设定类型的中文名(分镜画布的资产卡等处共用;设定集画布已下线,ADR-071) */
const TYPE_LABELS: Record<string, string> = {
  character: "角色",
  scene: "场景",
  item: "物品",
  custom: "自定义",
};

export const codexTypeLabel = (type: string) => TYPE_LABELS[type] ?? type;

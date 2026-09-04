/**
 * 角色层级(ADR-009):g(子, 父) = 子继承父的全部规则。
 * adapter 加载策略时注入 enforcer;层级刻意由代码声明、UI 仅展示(ADR-010),
 * 待角色层级管理 UI 落地后再入库存管。
 *
 * admin ⊇ creator ⊇ user;creator 专属规则(如未来的 /api/projects/*)
 * 挂 creator,user 不继承;admin 经层级与通配双重覆盖。
 *
 * 注意:初始路径规则的唯一事实源是 packages/db 的迁移 SQL(0001/0002),
 * 本文件不再含任何规则种子。
 */
export const ROLE_HIERARCHY: Array<[childRole: string, parentRole: string]> = [
  ["creator", "user"],
  ["admin", "creator"],
];

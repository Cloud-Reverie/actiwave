"use client";

import { ROLE_LABELS } from "@/components/admin-user-card";
import { useAdminRoles } from "@actiwave/api/react";

/**
 * 角色多选组(动态 RBAC:候选为 roles 表全量,不再是写死的系统三角色)。
 * 用户卡用它分配角色;角色编辑用它选择继承。excludeKey 用于编辑继承时排除自身。
 */
export function RoleCheckboxGroup({
  value,
  onToggle,
  excludeKey,
}: {
  value: readonly string[];
  onToggle: (key: string) => void;
  excludeKey?: string;
}) {
  const { data: roles } = useAdminRoles();
  const candidates = (roles ?? []).filter((r) => r.key !== excludeKey);
  if (candidates.length === 0) {
    return <p className="hint">暂无候选角色</p>;
  }
  return (
    <>
      {candidates.map((r) => (
        <label key={r.key} className="checkbox-label">
          <input
            type="checkbox"
            checked={value.includes(r.key)}
            onChange={() => onToggle(r.key)}
          />
          {ROLE_LABELS[r.key as keyof typeof ROLE_LABELS] ?? r.name}({r.key})
        </label>
      ))}
    </>
  );
}

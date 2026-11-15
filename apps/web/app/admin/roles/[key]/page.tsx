"use client";

import { useAdminRole, useAdminUpdateRole } from "@actiwave/api/react";
import { ApiError } from "@actiwave/api/client";
import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { useState } from "react";
import { Loading } from "@/components/loading";
import { RoleCheckboxGroup } from "@/components/role-checkbox-group";
import { useUnsavedChanges } from "@/lib/unsaved-changes";

/** 管理端 · 角色编辑:key 不可改;显示名与继承(直接上级)可配置(ADR-011) */
export default function EditRolePage() {
  const params = useParams<{ key: string }>();
  const key = typeof params?.key === "string" ? params.key : "";
  const router = useRouter();
  const { data: role, isLoading, isError } = useAdminRole(key);
  const updateRole = useAdminUpdateRole();
  const [name, setName] = useState<string | null>(null);
  const [inherits, setInherits] = useState<string[] | null>(null);
  const [formError, setFormError] = useState<string | null>(null);

  const currentInherits = inherits ?? role?.inherits ?? [];
  useUnsavedChanges(
    Boolean(
      role &&
        ((name !== null && name !== role.name) ||
          JSON.stringify([...currentInherits].sort()) !==
            JSON.stringify([...(role.inherits ?? [])].sort())),
    ),
  );

  const toggleInherit = (parentKey: string) => {
    setInherits(
      currentInherits.includes(parentKey)
        ? currentInherits.filter((k) => k !== parentKey)
        : [...currentInherits, parentKey],
    );
  };

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!role) return;
    setFormError(null);
    try {
      await updateRole.mutateAsync({
        key: role.key,
        name: name ?? role.name,
        inherits: currentInherits,
      });
      router.push("/admin/roles");
    } catch (err) {
      setFormError(err instanceof ApiError ? err.message : "保存失败,请重试");
    }
  };

  return (
    <main className="admin-content">
      <div className="form-card">
        <p className="back-link">
          <Link href="/admin/roles">← 返回角色列表</Link>
        </p>
        <h1>角色:{key}</h1>
        {isLoading && <Loading inline />}
        {isError && <p className="form-error">角色不存在或加载失败</p>}
        {role && (
          <form onSubmit={submit} noValidate>
            <label>
              标识(不可修改)
              <input value={role.key} disabled />
            </label>
            <label>
              显示名称
              <input
                value={name ?? role.name}
                onChange={(e) => setName(e.target.value)}
                maxLength={32}
              />
            </label>
            <fieldset className="roles-fieldset">
              <legend>继承自(勾选即获得其全部规则)</legend>
              <RoleCheckboxGroup
                value={currentInherits}
                onToggle={toggleInherit}
                excludeKey={role.key}
              />
            </fieldset>
            <p className="hint">
              不继承 user
              则该角色账号没有自助接口权限(如改资料)。继承关系成环会被拒绝。
            </p>
            <p className="hint">
              自有规则:
              {role.rules.length > 0
                ? role.rules.map((x) => `${x.method} ${x.pattern}`).join("、")
                : "无"}
              　
              <Link href={`/admin/roles/${role.key}/rules`}>
                管理路径规则 →
              </Link>
            </p>
            {formError && <p className="form-error">{formError}</p>}
            <button type="submit" disabled={updateRole.isPending}>
              {updateRole.isPending ? "保存中…" : "保存"}
            </button>
          </form>
        )}
      </div>
    </main>
  );
}

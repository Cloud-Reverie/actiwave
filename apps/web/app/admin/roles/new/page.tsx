"use client";

import { ApiError } from "@actiwave/api/client";
import { useAdminCreateRole } from "@actiwave/api/react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { RoleCheckboxGroup } from "@/components/role-checkbox-group";
import { useUnsavedChanges } from "@/lib/unsaved-changes";

/** 管理端 · 新建角色:key 创建后不可改,继承即声明上级(服务端防环) */
export default function NewRolePage() {
  const router = useRouter();
  const createRole = useAdminCreateRole();
  const [key, setKey] = useState("");
  const [name, setName] = useState("");
  const [inherits, setInherits] = useState<string[]>([]);
  const [formError, setFormError] = useState<string | null>(null);
  useUnsavedChanges(Boolean(key || name || inherits.length));

  const toggleInherit = (roleKey: string) => {
    setInherits((prev) =>
      prev.includes(roleKey)
        ? prev.filter((k) => k !== roleKey)
        : [...prev, roleKey],
    );
  };

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    setFormError(null);
    try {
      await createRole.mutateAsync({ key, name, inherits });
      router.push("/admin/roles");
    } catch (err) {
      if (err instanceof ApiError && err.issues.length > 0) {
        setFormError(err.issues.map((i) => i.message).join("; "));
        return;
      }
      setFormError(err instanceof ApiError ? err.message : "创建失败，请重试");
    }
  };

  return (
    <main className="admin-content">
      <div className="form-card">
        <p className="back-link">
          <Link href="/admin/roles">← 返回角色列表</Link>
        </p>
        <h1>新建角色</h1>
        <form onSubmit={submit} noValidate>
          <label>
            标识（创建后不可修改）
            <input
              value={key}
              onChange={(e) => setKey(e.target.value)}
              placeholder="如 editor"
              autoFocus
            />
          </label>
          <label>
            显示名称
            <input
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="如 内容编辑"
            />
          </label>
          <fieldset className="roles-fieldset">
            <legend>继承自</legend>
            <RoleCheckboxGroup value={inherits} onToggle={toggleInherit} />
          </fieldset>
          <p className="hint">
            继承即获得该角色及其全部上级的规则；不继承 user
            则该角色账号没有自助接口权限（如改资料）。创建后到「规则」页添加自有路径规则。
          </p>
          {formError && <p className="form-error">{formError}</p>}
          <button type="submit" disabled={createRole.isPending}>
            {createRole.isPending ? "创建中…" : "创建"}
          </button>
        </form>
      </div>
    </main>
  );
}

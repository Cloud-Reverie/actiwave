"use client";

import { ApiError } from "@qianmu/api/client";
import { useAdminCreateRole } from "@qianmu/api/react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";

/** 管理端 · 新建角色:key 创建后不可改 */
export default function NewRolePage() {
  const router = useRouter();
  const createRole = useAdminCreateRole();
  const [key, setKey] = useState("");
  const [name, setName] = useState("");
  const [formError, setFormError] = useState<string | null>(null);

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    setFormError(null);
    try {
      await createRole.mutateAsync({ key, name });
      router.push("/admin/roles");
    } catch (err) {
      if (err instanceof ApiError && err.issues.length > 0) {
        setFormError(err.issues.map((i) => i.message).join("; "));
        return;
      }
      setFormError(err instanceof ApiError ? err.message : "创建失败,请重试");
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
            标识(创建后不可修改)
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
          <p className="hint">
            新角色默认无任何权限,创建后到「规则」页添加路径规则;用户绑定在用户管理页进行。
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

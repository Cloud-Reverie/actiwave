"use client";

import {
  GENDER_VALUES,
  type Gender,
  type PublicUser,
  type RoleKey,
  type UserStatus,
} from "@actiwave/api";
import { ApiError } from "@actiwave/api/client";
import { useAdminCreateUser, useAdminUpdateUser } from "@actiwave/api/react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, type ReactNode } from "react";
import { RoleCheckboxGroup } from "./role-checkbox-group";
import { Select } from "./select";
import { useUnsavedChanges } from "@/lib/unsaved-changes";

export const GENDER_LABELS: Record<Gender, string> = {
  male: "男",
  female: "女",
  other: "其他",
  undisclosed: "不透露",
};

export const STATUS_LABELS: Record<UserStatus, string> = {
  active: "正常",
  banned: "封禁",
  /** ADR-041 防爆破:系统触发锁定,非人工指派状态 */
  locked: "已锁定",
  /** ADR-049:用户自助删除账号 */
  deleted: "已注销",
};

/** 状态下拉只暴露人工指派值;locked 由登录失败计数触发,用列表「解锁」操作恢复 */
export const SELECTABLE_STATUSES: UserStatus[] = ["active", "banned"];

export const ROLE_LABELS: Record<RoleKey, string> = {
  user: "普通用户",
  creator: "创作者",
  admin: "管理员",
};

/**
 * 管理端用户信息卡片:新建与编辑复用同一张。
 * create:用户名/密码必填;edit:用户名只读、密码留空不修改。
 */
export function AdminUserCard({
  mode,
  user,
  extra,
}: {
  mode: "create" | "edit";
  user?: PublicUser;
  /** 卡片下方追加的区块(编辑时的「套餐与额度」) */
  extra?: ReactNode;
}) {
  const router = useRouter();
  const createUser = useAdminCreateUser();
  const updateUser = useAdminUpdateUser();
  const [username, setUsername] = useState(user?.username ?? "");
  const [password, setPassword] = useState("");
  const [nickname, setNickname] = useState(user?.nickname ?? "");
  const [avatarUrl, setAvatarUrl] = useState(user?.avatarUrl ?? "");
  const [gender, setGender] = useState<Gender>(user?.gender ?? "undisclosed");
  const [status, setStatus] = useState<UserStatus>(user?.status ?? "active");
  const [roles, setRoles] = useState<RoleKey[]>(
    (user?.roles as RoleKey[]) ?? ["user"],
  );
  const [formError, setFormError] = useState<string | null>(null);
  const pending = createUser.isPending || updateUser.isPending;
  useUnsavedChanges(
    Boolean(password) ||
      username !== (user?.username ?? "") ||
      nickname !== (user?.nickname ?? "") ||
      avatarUrl !== (user?.avatarUrl ?? "") ||
      gender !== (user?.gender ?? "undisclosed") ||
      status !== (user?.status ?? "active") ||
      JSON.stringify([...roles].sort()) !==
        JSON.stringify([...(user?.roles ?? ["user"])].sort()),
  );

  const toggleRole = (key: RoleKey) => {
    setRoles((prev) =>
      prev.includes(key) ? prev.filter((r) => r !== key) : [...prev, key],
    );
  };

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    setFormError(null);
    try {
      if (mode === "create") {
        await createUser.mutateAsync({
          username,
          password,
          nickname,
          avatarUrl: avatarUrl === "" ? null : avatarUrl,
          gender,
          status,
          roles,
        });
      } else {
        const patch: Parameters<typeof updateUser.mutateAsync>[0]["patch"] = {
          nickname,
          avatarUrl: avatarUrl === "" ? null : avatarUrl,
          gender,
          status,
          roles,
        };
        if (password !== "") patch.password = password;
        await updateUser.mutateAsync({ id: user!.id, patch });
      }
      router.push("/admin");
    } catch (err) {
      if (err instanceof ApiError && err.issues.length > 0) {
        setFormError(err.issues.map((i) => i.message).join("; "));
        return;
      }
      setFormError(err instanceof ApiError ? err.message : "保存失败，请重试");
    }
  };

  return (
    <main className="admin-content">
      <div className="form-card">
        <p className="back-link">
          <Link href="/admin/users">← 返回用户列表</Link>
        </p>
        <h1>{mode === "create" ? "新建用户" : `编辑：@${user?.username}`}</h1>
        <form method="post" onSubmit={submit} noValidate>
          <label>
            用户名
            <input
              value={username}
              onChange={(e) => setUsername(e.target.value)}
              disabled={mode === "edit"}
              autoComplete="username"
              autoFocus
            />
          </label>
          <label>
            {mode === "create" ? "密码（至少 8 位）" : "重置密码（留空则不修改）"}
            <input
              type="password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              autoComplete="new-password"
              placeholder={mode === "edit" ? "留空则不修改" : undefined}
            />
          </label>
          <label>
            昵称
            <input
              value={nickname}
              onChange={(e) => setNickname(e.target.value)}
            />
          </label>
          <label>
            头像 URL
            <input
              value={avatarUrl}
              onChange={(e) => setAvatarUrl(e.target.value)}
              placeholder="https://…"
            />
          </label>
          <label>
            性别
            <Select<Gender>
              value={gender}
              onChange={setGender}
              options={GENDER_VALUES.map((g) => ({
                value: g,
                label: GENDER_LABELS[g],
              }))}
            />
          </label>
          <label>
            状态
            <Select<UserStatus>
              value={status}
              onChange={setStatus}
              options={SELECTABLE_STATUSES.map((s) => ({
                value: s,
                label: STATUS_LABELS[s],
              }))}
            />
          </label>
          <fieldset className="roles-fieldset">
            <legend>角色</legend>
            <RoleCheckboxGroup value={roles} onToggle={toggleRole} />
          </fieldset>

          {formError && <p className="form-error">{formError}</p>}

          <button type="submit" disabled={pending}>
            {pending ? "保存中…" : "保存"}
          </button>
        </form>
      </div>
      {extra}
    </main>
  );
}

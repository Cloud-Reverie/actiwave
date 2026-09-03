"use client";

import {
  GENDER_VALUES,
  ROLE_VALUES,
  USER_STATUS_VALUES,
  type Gender,
  type PublicUser,
  type RoleKey,
  type UserStatus,
} from "@qianmu/api";
import { ApiError } from "@qianmu/api/client";
import { useAdminCreateUser, useAdminUpdateUser } from "@qianmu/api/react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";

export const GENDER_LABELS: Record<Gender, string> = {
  male: "男",
  female: "女",
  other: "其他",
  undisclosed: "不透露",
};

export const STATUS_LABELS: Record<UserStatus, string> = {
  active: "正常",
  banned: "封禁",
};

export const ROLE_LABELS: Record<RoleKey, string> = {
  user: "普通用户",
  creator: "创作者",
  admin: "管理员",
};

/**
 * 管理端用户信息卡片:新建与编辑复用同一张。
 * create:用户名/密码必填;edit:用户名只读、密码留空不修改。
 */
export function AdminUserCard({ mode, user }: { mode: "create" | "edit"; user?: PublicUser }) {
  const router = useRouter();
  const createUser = useAdminCreateUser();
  const updateUser = useAdminUpdateUser();
  const [username, setUsername] = useState(user?.username ?? "");
  const [password, setPassword] = useState("");
  const [nickname, setNickname] = useState(user?.nickname ?? "");
  const [avatarUrl, setAvatarUrl] = useState(user?.avatarUrl ?? "");
  const [gender, setGender] = useState<Gender>(user?.gender ?? "undisclosed");
  const [status, setStatus] = useState<UserStatus>(user?.status ?? "active");
  const [roles, setRoles] = useState<RoleKey[]>(user?.roles as RoleKey[] ?? ["user"]);
  const [formError, setFormError] = useState<string | null>(null);
  const pending = createUser.isPending || updateUser.isPending;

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
      setFormError(err instanceof ApiError ? err.message : "保存失败,请重试");
    }
  };

  return (
    <main className="admin-content">
      <div className="form-card">
        <p className="back-link">
          <Link href="/admin/users">← 返回用户列表</Link>
        </p>
        <h1>{mode === "create" ? "新建用户" : `编辑:@${user?.username}`}</h1>
        <form onSubmit={submit} noValidate>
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
            {mode === "create" ? "密码(至少 8 位)" : "重置密码(留空则不修改)"}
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
            <input value={nickname} onChange={(e) => setNickname(e.target.value)} />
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
            <select value={gender} onChange={(e) => setGender(e.target.value as Gender)}>
              {GENDER_VALUES.map((g) => (
                <option key={g} value={g}>
                  {GENDER_LABELS[g]}
                </option>
              ))}
            </select>
          </label>
          <label>
            状态
            <select value={status} onChange={(e) => setStatus(e.target.value as UserStatus)}>
              {USER_STATUS_VALUES.map((s) => (
                <option key={s} value={s}>
                  {STATUS_LABELS[s]}
                </option>
              ))}
            </select>
          </label>
          <fieldset className="roles-fieldset">
            <legend>角色</legend>
            {ROLE_VALUES.map((key) => (
              <label key={key} className="checkbox-label">
                <input
                  type="checkbox"
                  checked={roles.includes(key)}
                  onChange={() => toggleRole(key)}
                />
                {ROLE_LABELS[key]}
              </label>
            ))}
          </fieldset>

          {formError && <p className="form-error">{formError}</p>}

          <button type="submit" disabled={pending}>
            {pending ? "保存中…" : "保存"}
          </button>
        </form>
      </div>
    </main>
  );
}

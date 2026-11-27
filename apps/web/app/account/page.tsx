"use client";

import { GENDER_VALUES, type Gender } from "@actiwave/api";
import { ApiError } from "@actiwave/api/client";
import {
  meQueryKey,
  useBecomeCreator,
  useChangePassword,
  useMe,
  useUpdateMe,
} from "@actiwave/api/react";
import { useQueryClient } from "@tanstack/react-query";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { Loading } from "@/components/loading";
import { Select } from "@/components/select";
import { RequireAuth } from "@/lib/auth-guards";
import { tokenStore, useToken } from "@/lib/token";
import { useUnsavedChanges, confirmNavigation } from "@/lib/unsaved-changes";

const GENDER_LABELS: Record<Gender, string> = {
  male: "男",
  female: "女",
  other: "其他",
  undisclosed: "不透露",
};

const ROLE_LABELS: Record<string, string> = {
  user: "普通用户",
  creator: "创作者",
  admin: "管理员",
};

function AccountCard() {
  const token = useToken();
  const router = useRouter();
  const { data: me, isLoading, isError } = useMe(!!token);
  const qc = useQueryClient();
  const updateMe = useUpdateMe();
  const becomeCreator = useBecomeCreator();
  const [formError, setFormError] = useState<string | null>(null);
  const [inviteCode, setInviteCode] = useState("");
  const [saved, setSaved] = useState(false);
  const [form, setForm] = useState<{ nickname: string; gender: Gender } | null>(
    null,
  );
  useUnsavedChanges(
    Boolean(
      form &&
        me &&
        (form.nickname !== me.nickname || form.gender !== me.gender),
    ),
  );

  useEffect(() => {
    if (me && !form) setForm({ nickname: me.nickname, gender: me.gender });
  }, [me, form]);

  const logout = async () => {
    if (!(await confirmNavigation())) return;
    tokenStore.clear();
    // 清 me 缓存:避免下次登录/注册后短暂显示上一个用户
    qc.removeQueries({ queryKey: meQueryKey });
    router.replace("/login");
  };

  if (isLoading) return <Loading />;
  if (isError || !me)
    return <p className="form-error">无法获取用户信息,请重新登录</p>;

  return (
    <div className="account-sections">
      <section className="account-profile">
        <dl className="profile-facts">
          <div>
            <dt>用户名</dt>
            <dd>{me.username}</dd>
          </div>
          <div>
            <dt>身份</dt>
            <dd>{me.roles.map((r) => ROLE_LABELS[r] ?? r).join(" + ")}</dd>
          </div>
        </dl>

        {form && (
          <form
            method="post"
            onSubmit={async (event) => {
              event.preventDefault();
              setFormError(null);
              setSaved(false);
              try {
                await updateMe.mutateAsync({
                  nickname: form.nickname,
                  gender: form.gender,
                });
                setSaved(true);
              } catch (err) {
                setFormError(
                  err instanceof ApiError ? err.message : "保存失败,请重试",
                );
              }
            }}
          >
            <label>
              昵称
              <input
                value={form.nickname}
                onChange={(e) => setForm({ ...form, nickname: e.target.value })}
              />
            </label>
            <label>
              性别
              <Select<Gender>
                value={form.gender}
                onChange={(gender) => setForm({ ...form, gender })}
                options={GENDER_VALUES.map((g) => ({
                  value: g,
                  label: GENDER_LABELS[g],
                }))}
              />
            </label>
            {formError && <p className="form-error">{formError}</p>}
            {saved && <p className="form-ok">已保存</p>}
            <button type="submit" disabled={updateMe.isPending}>
              {updateMe.isPending ? "保存中…" : "保存"}
            </button>
          </form>
        )}

        {!me.roles.includes("creator") && (
          <>
            <label>
              <span>创作者邀请码</span>
              <input
                value={inviteCode}
                onChange={(e) => setInviteCode(e.target.value)}
                placeholder="没有邀请码可留空"
                maxLength={64}
                autoComplete="off"
              />
            </label>
            <button
              className="ghost"
              disabled={becomeCreator.isPending}
              onClick={async () => {
                setFormError(null);
                try {
                  const code = inviteCode.trim();
                  await becomeCreator.mutateAsync(code ? { inviteCode: code } : {});
                } catch (err) {
                  setFormError(
                    err instanceof ApiError ? err.message : "开通失败,请重试",
                  );
                }
              }}
            >
              {becomeCreator.isPending ? "开通中…" : "成为创作者"}
            </button>
          </>
        )}
        {me.roles.includes("creator") && (
          <p className="hint">
            你已是创作者,进入
            <Link href="/create">创作端</Link>
          </p>
        )}

        <button className="ghost" onClick={logout}>
          退出登录
        </button>
      </section>
      <ChangePasswordCard />
    </div>
  );
}

/** 自助改密(ADR-041):旧密码 + 新密码 ×2,成功后原地提示 */
function ChangePasswordCard() {
  const changePassword = useChangePassword();
  const [pwError, setPwError] = useState<string | null>(null);
  const [pwOk, setPwOk] = useState(false);
  const [oldPassword, setOldPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  useUnsavedChanges(Boolean(oldPassword || newPassword || confirmPassword));

  const invalid =
    newPassword.length < 8 ||
    newPassword !== confirmPassword ||
    oldPassword.length === 0;

  return (
    <form
      method="post"
      className="change-password-form"
      onSubmit={async (event) => {
        event.preventDefault();
        setPwError(null);
        setPwOk(false);
        if (newPassword !== confirmPassword) {
          setPwError("两次输入的新密码不一致");
          return;
        }
        try {
          await changePassword.mutateAsync({ oldPassword, newPassword });
          setPwOk(true);
          setOldPassword("");
          setNewPassword("");
          setConfirmPassword("");
        } catch (err) {
          setPwError(err instanceof ApiError ? err.message : "修改失败,请重试");
        }
      }}
    >
      <h2>修改密码</h2>
      <label>
        原密码
        <input
          type="password"
          value={oldPassword}
          onChange={(e) => setOldPassword(e.target.value)}
          autoComplete="current-password"
        />
      </label>
      <label>
        新密码(至少 8 位)
        <input
          type="password"
          value={newPassword}
          onChange={(e) => setNewPassword(e.target.value)}
          autoComplete="new-password"
        />
      </label>
      <label>
        确认新密码
        <input
          type="password"
          value={confirmPassword}
          onChange={(e) => setConfirmPassword(e.target.value)}
          autoComplete="new-password"
        />
      </label>
      {pwError && <p className="form-error">{pwError}</p>}
      {pwOk && <p className="form-ok">密码已修改,下次登录请使用新密码</p>}
      <button
        type="submit"
        className="ghost"
        disabled={changePassword.isPending || invalid}
      >
        {changePassword.isPending ? "提交中…" : "修改密码"}
      </button>
    </form>
  );
}

export default function AccountPage() {
  return (
    <RequireAuth>
      <main className="page account-page">
        <div>
          <h1>我的账号</h1>
          <p className="hint">管理你的公开资料与账号安全。</p>
          <AccountCard />
        </div>
      </main>
    </RequireAuth>
  );
}

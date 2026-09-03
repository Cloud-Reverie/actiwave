"use client";

import {
  GENDER_VALUES,
  type Gender,
} from "@qianmu/api";
import { ApiError } from "@qianmu/api/client";
import { meQueryKey, useBecomeCreator, useMe, useUpdateMe } from "@qianmu/api/react";
import { useQueryClient } from "@tanstack/react-query";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { SiteHeader } from "@/components/site-header";
import { RequireAuth } from "@/lib/auth-guards";
import { tokenStore, useToken } from "@/lib/token";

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
  const [saved, setSaved] = useState(false);
  const [form, setForm] = useState<{ nickname: string; gender: Gender } | null>(null);

  useEffect(() => {
    if (me && !form) setForm({ nickname: me.nickname, gender: me.gender });
  }, [me, form]);

  const logout = () => {
    tokenStore.clear();
    // 清 me 缓存:避免下次登录/注册后短暂显示上一个用户
    qc.removeQueries({ queryKey: meQueryKey });
    router.replace("/login");
  };

  if (isLoading) return <p className="hint">加载中…</p>;
  if (isError || !me) return <p className="form-error">无法获取用户信息,请重新登录</p>;

  return (
    <>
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
          onSubmit={async (event) => {
            event.preventDefault();
            setFormError(null);
            setSaved(false);
            try {
              await updateMe.mutateAsync({ nickname: form.nickname, gender: form.gender });
              setSaved(true);
            } catch (err) {
              setFormError(err instanceof ApiError ? err.message : "保存失败,请重试");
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
            <select
              value={form.gender}
              onChange={(e) => setForm({ ...form, gender: e.target.value as Gender })}
            >
              {GENDER_VALUES.map((g) => (
                <option key={g} value={g}>
                  {GENDER_LABELS[g]}
                </option>
              ))}
            </select>
          </label>
          {formError && <p className="form-error">{formError}</p>}
          {saved && <p className="form-ok">已保存</p>}
          <button type="submit" disabled={updateMe.isPending}>
            {updateMe.isPending ? "保存中…" : "保存"}
          </button>
        </form>
      )}

      {!me.roles.includes("creator") && (
        <button
          className="ghost"
          disabled={becomeCreator.isPending}
          onClick={async () => {
            setFormError(null);
            try {
              await becomeCreator.mutateAsync();
            } catch (err) {
              setFormError(err instanceof ApiError ? err.message : "开通失败,请重试");
            }
          }}
        >
          {becomeCreator.isPending ? "开通中…" : "成为创作者"}
        </button>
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
    </>
  );
}

export default function AccountPage() {
  return (
    <>
      <SiteHeader />
      <RequireAuth>
        <main className="auth-page">
          <div className="auth-card">
            <h1>我的账号</h1>
            <AccountCard />
          </div>
        </main>
      </RequireAuth>
    </>
  );
}

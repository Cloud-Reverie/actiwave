"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { LoginSchema, type LoginInput } from "@actiwave/api";
import { ApiError } from "@actiwave/api/client";
import { useLogin } from "@actiwave/api/react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { useForm } from "react-hook-form";
import { PasswordField } from "@/components/password-field";
import { tokenStore, useToken } from "@/lib/token";
import { readNext, registerHref } from "@/lib/login-redirect";
import { AuthStory } from "@/components/auth-story";
import { Loading } from "@/components/loading";

export default function LoginPage() {
  const router = useRouter();
  const login = useLogin();
  const [formError, setFormError] = useState<string | null>(null);
  const token = useToken();
  // ?next= 只在浏览器里读(页面是静态预渲染的)
  const [next, setNext] = useState<string | null>(null);
  useEffect(() => setNext(readNext()), []);
  // 已登录:不再显示登录表单,直接去要去的页面(登录成功后也走这里)
  useEffect(() => {
    if (typeof token === "string") router.replace(readNext() ?? "/");
  }, [token, router]);
  const {
    register,
    handleSubmit,
    formState: { errors },
  } = useForm<LoginInput>({ resolver: zodResolver(LoginSchema) });

  const onSubmit = handleSubmit(async (values) => {
    setFormError(null);
    try {
      const result = await login.mutateAsync(values);
      tokenStore.set(result.accessToken);
    } catch (err) {
      setFormError(
        err instanceof ApiError ? err.message : "登录失败，请稍后重试",
      );
    }
  });

  if (typeof token === "string") return <Loading />;

  return (
    <main className="auth-page">
      <AuthStory />
      <div className="auth-card">
        <h1>登录凌波</h1>
        {next && <p className="hint auth-next-hint">这个页面需要先登录，登录后会自动回到刚才的页面。</p>}
        <form method="post" onSubmit={onSubmit} noValidate>
          <label>
            用户名
            <input
              {...register("username")}
              autoComplete="username"
              autoFocus
            />
          </label>
          {errors.username && (
            <p className="field-error">{errors.username.message}</p>
          )}

          <label>
            密码
            <PasswordField
              {...register("password")}
              autoComplete="current-password"
            />
          </label>
          {errors.password && (
            <p className="field-error">{errors.password.message}</p>
          )}

          {formError && <p className="form-error">{formError}</p>}

          <button type="submit" disabled={login.isPending}>
            {login.isPending ? "登录中…" : "登录"}
          </button>
        </form>
        <p className="hint">
          还没有账号？
          <Link href={registerHref(next)}>注册</Link>
        </p>
      </div>
    </main>
  );
}

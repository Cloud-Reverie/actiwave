"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { LoginSchema, type LoginInput } from "@actiwave/api";
import { ApiError } from "@actiwave/api/client";
import { useLogin } from "@actiwave/api/react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { useForm } from "react-hook-form";
import { PasswordField } from "@/components/password-field";
import { tokenStore } from "@/lib/token";
import { AuthStory } from "@/components/auth-story";

export default function LoginPage() {
  const router = useRouter();
  const login = useLogin();
  const [formError, setFormError] = useState<string | null>(null);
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
      router.replace("/");
    } catch (err) {
      setFormError(
        err instanceof ApiError ? err.message : "登录失败,请稍后重试",
      );
    }
  });

  return (
    <main className="auth-page">
      <AuthStory />
      <div className="auth-card">
        <h1>登录凌波</h1>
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
          还没有账号?
          <Link href="/register">注册</Link>
        </p>
      </div>
    </main>
  );
}

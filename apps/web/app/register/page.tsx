"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import {
  GENDER_VALUES,
  RegisterSchema,
  type Gender,
  type RegisterFormValues,
  type RegisterInput,
} from "@actiwave/api";
import { ApiError } from "@actiwave/api/client";
import { useRegister } from "@actiwave/api/react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { useForm } from "react-hook-form";
import { PasswordField } from "@/components/password-field";
import { Select } from "@/components/select";
import { loginHref, readNext } from "@/lib/login-redirect";
import { tokenStore, useToken } from "@/lib/token";
import { AuthStory } from "@/components/auth-story";
import { Loading } from "@/components/loading";

const GENDER_LABELS: Record<Gender, string> = {
  male: "男",
  female: "女",
  other: "其他",
  undisclosed: "不透露",
};

export default function RegisterPage() {
  const router = useRouter();
  const registerMutation = useRegister();
  const [formError, setFormError] = useState<string | null>(null);
  const token = useToken();
  // ?next= 只在浏览器里读(页面是静态预渲染的);注册完、或已经登录,直接去要去的页面
  const [next, setNext] = useState<string | null>(null);
  useEffect(() => setNext(readNext()), []);
  useEffect(() => {
    if (typeof token === "string") router.replace(readNext() ?? "/");
  }, [token, router]);
  const {
    register,
    handleSubmit,
    setValue,
    watch,
    formState: { errors },
  } = useForm<RegisterFormValues, unknown, RegisterInput>({
    resolver: zodResolver(RegisterSchema),
    defaultValues: { gender: "undisclosed" },
  });

  const onSubmit = handleSubmit(async (values) => {
    setFormError(null);
    try {
      const result = await registerMutation.mutateAsync(values);
      tokenStore.set(result.accessToken);
    } catch (err) {
      if (err instanceof ApiError && err.issues.length > 0) {
        setFormError(err.issues.map((i) => i.message).join("; "));
        return;
      }
      setFormError(
        err instanceof ApiError ? err.message : "注册失败，请稍后重试",
      );
    }
  });

  if (typeof token === "string") return <Loading />;

  return (
    <main className="auth-page">
      <AuthStory />
      <div className="auth-card">
        <h1>注册凌波</h1>
        {next && <p className="hint auth-next-hint">注册后会自动回到刚才的页面。</p>}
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
            密码（至少 8 位）
            <PasswordField
              {...register("password")}
              autoComplete="new-password"
            />
          </label>
          {errors.password && (
            <p className="field-error">{errors.password.message}</p>
          )}

          <label>
            昵称（可选，默认同用户名）
            <input {...register("nickname")} />
          </label>
          {errors.nickname && (
            <p className="field-error">{errors.nickname.message}</p>
          )}

          <label>
            性别
            <Select<Gender>
              value={watch("gender") ?? "undisclosed"}
              onChange={(v) => setValue("gender", v, { shouldValidate: true })}
              options={GENDER_VALUES.map((g) => ({
                value: g,
                label: GENDER_LABELS[g],
              }))}
            />
          </label>

          {formError && <p className="form-error">{formError}</p>}

          <button type="submit" disabled={registerMutation.isPending}>
            {registerMutation.isPending ? "注册中…" : "注册"}
          </button>
        </form>
        <p className="hint">
          已有账号？
          <Link href={loginHref(next)}>登录</Link>
        </p>
      </div>
    </main>
  );
}

"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { ApiError, useMe, useRemixWork } from "@actiwave/api/react";
import { useToken } from "@/lib/token";
import { currentPath, loginHref } from "@/lib/login-redirect";

/**
 * 消费端「我要改编」按钮:复制开放改编的公开作品到调用者作品库(创作者)。
 * 未登录 → 跳登录;已登录非创作者 → 跳账号页(自助开通创作者);创作者 → 复制后跳新作品画布。
 * 按钮常驻:作者未开放改编时置灰不可点(title 说明),与可改编作品保持同一卡面骨架。
 * 卡片在首页 SSR 内,本组件 client 边界:token 三态(undefined 水合中)期间禁用,避免水合抖动。
 */
export function WorkRemixButton({ workId, sourceVersion, disabled = false }: { workId: string; sourceVersion: number; disabled?: boolean }) {
  const router = useRouter();
  const token = useToken();
  const loggedIn = typeof token === "string";
  const me = useMe(!disabled && loggedIn);
  const isCreator = Boolean(me.data?.roles.includes("creator"));
  const remix = useRemixWork();
  const [hint, setHint] = useState<string | null>(null);

  const onClick = () => {
    setHint(null);
    if (!loggedIn) {
      router.push(loginHref(currentPath()));
      return;
    }
    if (!isCreator) {
      router.push("/account"); // 未开通创作者:账号页自助开通
      return;
    }
    remix.mutate({ workId, sourceVersion }, {
      onSuccess: (r) => router.push(`/create/projects/${r.projectId}`),
      onError: (err) => {
        if (err instanceof ApiError && err.status === 403) {
          router.push("/account"); // casbin 拒(角色变动/未开通):引导开通
          return;
        }
        setHint(err instanceof ApiError ? err.message : "复制失败,请重试");
      },
    });
  };

  if (disabled) {
    return (
      <button type="button" className="btn btn-violet" disabled title="作者未开放此版本改编,或此版本缺少创作快照">
        我要改编
      </button>
    );
  }

  const busy = remix.isPending || token === undefined;
  return (
    <span className="remix-wrap">
      <button type="button" className="btn btn-violet" disabled={busy} onClick={onClick} title="复制到你的作品库,自由改编">
        {remix.isPending ? "复制中…" : "我要改编"}
      </button>
      {hint ? <span className="remix-hint">{hint}</span> : null}
    </span>
  );
}

"use client";

import { ApiError } from "@actiwave/api/client";
import { useBecomeCreator, useCreatorJoin } from "@actiwave/api/react";
import Link from "next/link";
import { useState } from "react";
import { Loading } from "@/components/loading";

const COPY = {
  code: { title: "填好邀请码就能开始创作", intro: "目前还在内测，创作需要邀请码。开通后马上写第一部作品。" },
  open: { title: "开通后就能开始创作", intro: "点一下就好，不用填别的。开通后马上写第一部作品。" },
  closed: { title: "创作还没有对外开放", intro: "现在要由管理员开通。开通后再点「开始创作」，就能写第一部作品。" },
} as const;

/**
 * 不是创作者点了「开始创作」时的开通页(ADR-093):由创作端的访问守卫就地显示,
 * 开通成功后权限重新查一遍,直接换成要去的页面(新建向导或别的创作页)。出错写在输入框下面。
 */
export function JoinCreator() {
  const join = useCreatorJoin();
  const become = useBecomeCreator();
  const [code, setCode] = useState("");
  const [error, setError] = useState<string | null>(null);
  if (join.isLoading) return <Loading />;
  const mode = join.data?.mode ?? "code";
  const copy = COPY[mode];

  const submit = async () => {
    const inviteCode = code.trim();
    if (mode === "code" && !inviteCode) return setError("先填上邀请码，再开通。");
    setError(null);
    try {
      await become.mutateAsync(inviteCode ? { inviteCode } : {});
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "没有开通成功，请重试。");
    }
  };

  return (
    <main className="auth-page join-page">
      <figure className="join-art">
        <img src="/illustrations/rain-alley.svg" alt="" />
        <figcaption>
          <b>一句话，写成一部能玩的故事</b>
          <span>说出你的灵感，AI 会写好人物、分镜和结局，马上就能试玩。</span>
        </figcaption>
      </figure>
      <div className="auth-card">
        <h1>{copy.title}</h1>
        <p className="hint">{copy.intro}</p>
        {mode !== "closed" && (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void submit();
            }}
            noValidate
          >
            {mode === "code" && (
              <label>
                邀请码
                <input
                  value={code}
                  onChange={(e) => {
                    setCode(e.target.value);
                    setError(null);
                  }}
                  placeholder="填写邀请码"
                  maxLength={64}
                  autoComplete="off"
                  autoFocus
                  aria-invalid={error ? true : undefined}
                  aria-describedby={error ? "join-error" : undefined}
                />
              </label>
            )}
            {error && (
              <p className="field-error" id="join-error" role="alert">
                {error}
              </p>
            )}
            <button type="submit" disabled={become.isPending}>
              {become.isPending ? "开通中…" : "开通并开始创作"}
            </button>
          </form>
        )}
        <Link className="join-later" href="/">
          {mode === "code" ? "没有邀请码，先看看别人的作品" : "先看看别人的作品"}
        </Link>
      </div>
    </main>
  );
}

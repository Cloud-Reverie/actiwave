"use client";

import Link from "next/link";
import { useEffect } from "react";
import { StatusPage } from "@/components/status-page";

export default function ErrorPage({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  useEffect(() => {
    console.error(error);
  }, [error]);
  return (
    <StatusPage
      title="页面出了点问题"
      actions={
        <>
          <button type="button" className="btn btn-primary" onClick={reset}>
            重试
          </button>
          <Link className="btn btn-secondary" href="/">
            回到首页
          </Link>
        </>
      }
    >
      刷新一下通常就好；如果一直这样，请把出问题的页面地址告诉我们。
    </StatusPage>
  );
}

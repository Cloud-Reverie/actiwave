"use client";

import Link from "next/link";
import { RequireRole } from "@/lib/auth-guards";

/** 平台管理端(需 admin 角色):审核队列、用户管理、运营工具将在此落地 */
export default function AdminPage() {
  return (
    <RequireRole role="admin" areaName="平台管理">
      <nav className="site-nav">
        <Link className="brand" href="/">
          千幕
        </Link>
        <span className="spacer" />
        <Link href="/account">我的账号</Link>
      </nav>
      <main className="page">
        <h1>平台管理</h1>
        <p className="hint">审核队列、用户管理与运营工具将在此落地(后置里程碑)。</p>
      </main>
    </RequireRole>
  );
}

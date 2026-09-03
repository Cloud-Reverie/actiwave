"use client";

import Link from "next/link";
import { RequireRole } from "@/lib/auth-guards";

/** 创作端(需 creator 角色):编辑器三视图(分支图/分镜/设定集)将在此落地 */
export default function CreatePage() {
  return (
    <RequireRole role="creator" areaName="创作端">
      <nav className="site-nav">
        <Link className="brand" href="/">
          千幕
        </Link>
        <span className="spacer" />
        <Link href="/account">我的账号</Link>
      </nav>
      <main className="page">
        <h1>创作端</h1>
        <p className="hint">
          剧本编辑器三视图(分支图 / 分镜 / 设定集)与 AI 生成面板将在此落地(M0)。
        </p>
      </main>
    </RequireRole>
  );
}

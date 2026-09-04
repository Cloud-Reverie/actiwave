"use client";

import Link from "next/link";
import { RequireAccess } from "@/lib/auth-guards";

/** 创作端(策略:/create 规则):编辑器三视图(分支图/分镜/设定集)将在此落地 */
export default function CreatePage() {
  return (
    <RequireAccess
      area="/create"
      areaName="创作端"
      hint={
        <>
          需要「创作者」身份,可在<Link href="/account">我的账号</Link>页自助开通。
        </>
      }
    >
      <main className="page">
        <h1>创作端</h1>
        <p className="hint">
          剧本编辑器三视图(分支图 / 分镜 / 设定集)与 AI 生成面板将在此落地(M0)。
        </p>
      </main>
    </RequireAccess>
  );
}

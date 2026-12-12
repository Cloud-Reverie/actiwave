import Link from "next/link";
import type { ReactNode } from "react";

/** 整页状态(404、出错、内容不存在):居中卡片 + 一句说明 + 回去的路 */
export function StatusPage({
  code,
  title,
  children,
  actions,
}: {
  code?: string;
  title: string;
  children?: ReactNode;
  actions?: ReactNode;
}) {
  return (
    <main className="status-page">
      <div className="status-card" role="alert">
        {code && <div className="status-code">{code}</div>}
        <h1>{title}</h1>
        {children && <p>{children}</p>}
        <div className="status-actions">
          {actions ?? (
            <Link className="btn btn-primary" href="/">
              回到首页
            </Link>
          )}
        </div>
      </div>
    </main>
  );
}

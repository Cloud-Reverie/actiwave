/**
 * 千幕共享组件库 —— Studio 与公共站复用。规划以 shadcn/ui 为基座(Tailwind 接入后迁移)。
 * 当前为 M0 占位。
 */
import type { ReactNode } from "react";

export const UI_VERSION = "0.0.1";

export function Badge({ children }: { children: ReactNode }) {
  return (
    <span
      style={{
        display: "inline-block",
        padding: "2px 8px",
        borderRadius: 999,
        background: "#1f2937",
        color: "#f9fafb",
        fontSize: 12,
      }}
    >
      {children}
    </span>
  );
}

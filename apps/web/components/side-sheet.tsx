"use client";

import type { ReactNode } from "react";

/**
 * 通用右侧滑出面板:第一行「标题 + ✕」,下方依次排业务控件(children)。
 * 常挂 + .open 切换,滑入滑出均带动画;上下撑满屏幕。
 */
export function SideSheet({
  open,
  title,
  onClose,
  children,
}: {
  open: boolean;
  title: string;
  onClose: () => void;
  children: ReactNode;
}) {
  return (
    <div className={`side-sheet${open ? " open" : ""}`} aria-hidden={!open}>
      <div className="side-sheet-head">
        <h4>{title}</h4>
        <button type="button" className="side-sheet-close" aria-label="关闭面板" onClick={onClose}>
          ✕
        </button>
      </div>
      <div className="side-sheet-body">{children}</div>
    </div>
  );
}

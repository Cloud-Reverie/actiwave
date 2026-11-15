"use client";

import type { ReactNode } from "react";
import { Overlay } from "./overlay";

/**
 * 通用居中模态(ADR-025 首个实现):遮罩 + 内容卡,Esc/点遮罩关闭。
 * 与 window.confirm 不同,内容区可携带预览图等富内容(槽位换图确认等)。
 * 关闭即卸载(条件渲染由调用方控制),open 仅控制出现与否的便捷缺省。
 */
export function Modal({
  title,
  onClose,
  children,
  width = 420,
  titleClassName,
}: {
  title: string;
  onClose: () => void;
  children: ReactNode;
  /** 内容卡宽度(px),缺省 420 */
  width?: number;
  /** 标题附加类(如发布弹窗的渐变字 modal-title-brand,ADR-037 境四) */
  titleClassName?: string;
}) {
  return (
    <Overlay onClose={onClose}>
      <div className="app-modal-mask" onClick={onClose} role="presentation">
        <div
          className="app-modal"
          style={{ width: `min(${width}px, calc(100vw - 32px))` }}
          role="dialog"
          aria-modal="true"
          aria-label={title}
          onClick={(e) => e.stopPropagation()}
        >
          <div className="app-modal-head">
            <h4 className={titleClassName}>{title}</h4>
            <button
              type="button"
              className="side-sheet-close"
              aria-label="关闭"
              onClick={onClose}
            >
              ✕
            </button>
          </div>
          <div className="app-modal-body">{children}</div>
        </div>
      </div>
    </Overlay>
  );
}

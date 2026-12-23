"use client";

import { useEffect, useState, type ReactNode } from "react";
import {
  useUnsavedChanges,
  confirmDiscardChanges,
} from "@/lib/unsaved-changes";
import { Overlay } from "./overlay";
import { DraftChangeContext, DraftSettledContext } from "./draft-change";

/**
 * 通用右侧滑出面板:第一行「标题 + ✕」,下方依次排业务控件(children)。
 * 常挂 + .open 切换,滑入滑出均带动画;上下撑满屏幕。
 * 滑出时屏幕其余部分蒙一层近透明遮罩,点击遮罩即关闭。
 * 宽度默认 360(CSS --side-sheet-w 兜底,2026-09-13 统一加宽);控件排布复杂的业务面板(如实体卡槽位编辑)
 * 传 width 覆盖(ADR-025)。
 */
export function SideSheet({
  open,
  title,
  onClose,
  children,
  width,
  guardChanges = true,
}: {
  open: boolean;
  title: string;
  onClose: () => void;
  children: ReactNode;
  /** 面板宽度(px);缺省 360,样式表兜底 */
  width?: number;
  guardChanges?: boolean;
}) {
  const [changed, setChanged] = useState(false);
  useEffect(() => {
    if (!open) setChanged(false);
  }, [open]);
  useUnsavedChanges(open && guardChanges && changed);
  const close = async () => {
    if (!guardChanges || (await confirmDiscardChanges(changed))) onClose();
  };
  if (!open) return null;
  return (
    <Overlay onClose={close}>
      <div
        className={`side-sheet-mask${open ? " open" : ""}`}
        onClick={close}
        aria-hidden
      />
      <div
        className={`side-sheet${open ? " open" : ""}`}
        style={
          width
            ? ({
                ["--side-sheet-w" as string]: `${width}px`,
              } as React.CSSProperties)
            : undefined
        }
        aria-hidden={!open}
        role="dialog"
        aria-modal="true"
        aria-label={title}
      >
        <div className="side-sheet-head">
          <h4>{title}</h4>
          <button
            type="button"
            className="side-sheet-close"
            aria-label="关闭面板"
            onClick={close}
          >
            ✕
          </button>
        </div>
        <DraftChangeContext.Provider value={() => setChanged(true)}>
          <DraftSettledContext.Provider value={() => setChanged(false)}>
            <div
              className="side-sheet-body"
              // 只在冒泡阶段记「改过了」:捕获阶段先改状态会触发一次重渲染,把受控输入框打回旧值,第一个字就丢了(P-144)
              onChange={() => setChanged(true)}
              onInput={() => setChanged(true)}
            >
              {children}
            </div>
          </DraftSettledContext.Provider>
        </DraftChangeContext.Provider>
      </div>
    </Overlay>
  );
}

"use client";
import { useEffect, useRef, useState } from "react";
import { installDiscardHandler } from "@/lib/unsaved-changes";
import { Modal } from "./modal";

export function DiscardConfirmation() {
  const [open, setOpen] = useState(false);
  const waiting = useRef<((accepted: boolean) => void)[]>([]);
  const finish = (accepted: boolean) => {
    waiting.current.splice(0).forEach((resolve) => resolve(accepted));
    setOpen(false);
  };
  useEffect(() => {
    const uninstall = installDiscardHandler(
      () =>
        new Promise<boolean>((resolve) => {
          waiting.current.push(resolve);
          setOpen(true);
        }),
    );
    return () => {
      uninstall();
      waiting.current.splice(0).forEach((resolve) => resolve(false));
    };
  }, []);
  return open ? (
    <Modal title="放弃未保存的修改？" onClose={() => finish(false)}>
      <p>当前修改尚未保存。离开后将丢失这些修改。</p>
      <div className="slot-confirm-actions">
        <button
          type="button"
          className="btn btn-secondary"
          onClick={() => finish(false)}
        >
          继续编辑
        </button>
        <button
          type="button"
          className="btn btn-primary"
          onClick={() => finish(true)}
        >
          放弃修改
        </button>
      </div>
    </Modal>
  ) : null;
}

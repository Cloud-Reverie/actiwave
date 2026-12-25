"use client";

/** 手机版分镜里两边都改过时的选择框 */
import type { ReactNode } from "react";
import type { OpTarget, SessionConflict } from "@actiwave/canvas-model";
import { withMentions } from "@/components/phone/kit";
import { conflictOf, showValue, useEditorEnv } from "../editor-kit";

/** 同一处在别处也改了:两个值上下摆,点「用这个」留下一个 */
export function PhoneConflict({ conflict, label, format = showValue }: { conflict: SessionConflict; label: string; format?: (v: unknown) => string }) {
  const env = useEditorEnv();
  const mine = conflict.op.op === "set" ? conflict.op.value : undefined;
  const side = (who: string, value: unknown, run: () => void) => (
    <div className="shp-card">
      <strong>{who}</strong>
      <p>{withMentions(format(value))}</p>
      <button type="button" className="shp-sm" onClick={run}>
        用这个
      </button>
    </div>
  );
  return (
    <div className="shp-wbox conflict" role="alert">
      <p>
        <strong>「{label}」在别处也改了。</strong>选一个留下，其它改动都已经存好。
      </p>
      {side("这台手机上的", mine, () => env.keepMine(conflict.id))}
      {side("别处改成的", conflict.current, () => env.dismiss(conflict.id))}
    </div>
  );
}

/** 有冲突就显示冲突框,没有就显示原来的内容 */
export function OrConflict({ target, field, label, format, children }: { target: OpTarget; field: string; label: string; format?: (v: unknown) => string; children: ReactNode }) {
  const env = useEditorEnv();
  const conflict = conflictOf(env.conflicts, target, field);
  return conflict ? <PhoneConflict conflict={conflict} label={label} format={format} /> : <>{children}</>;
}

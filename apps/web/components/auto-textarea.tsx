"use client";

import { useEffect, useRef } from "react";

/** 自动撑高的 textarea:内容变多即变高,框内永不出现滚动条(滚动交给外层容器);
 *  rows 充当最小高度(height:auto 时 scrollHeight 不小于 rows 固有高度)。 */
export function AutoTextarea({
  value,
  style,
  ...rest
}: React.TextareaHTMLAttributes<HTMLTextAreaElement> & { value: string }) {
  const ref = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.style.height = "auto";
    // +2 = 上下 border(border-box 下 clientHeight 不含 border,不补会裁掉最后一行)
    el.style.height = `${el.scrollHeight + 2}px`;
  }, [value]);
  // 结构性兜底:永不内滚/禁拖拽/不被 flex 容器压缩(调用方可用 style 覆盖);高度由 effect 接管
  return <textarea {...rest} ref={ref} value={value} style={{ overflowY: "hidden", resize: "none", flexShrink: 0, ...style }} />;
}

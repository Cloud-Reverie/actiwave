"use client";

import { useState, type ReactNode } from "react";
import { useFormFactor } from "@/lib/form-factor";

/**
 * 次要筛选项的收纳(ADR-052):手机竖屏收进「筛选」按钮,点开后在原位展开;
 * 其它档位原样渲染子元素,不改变桌面布局。
 */
export function FilterDisclosure({
  activeCount,
  children,
}: {
  /** 已生效的筛选数,显示在按钮角标上 */
  activeCount: number;
  children: ReactNode;
}) {
  const formFactor = useFormFactor();
  const [open, setOpen] = useState(false);
  if (formFactor !== "phone") return <>{children}</>;
  return (
    <>
      <button
        type="button"
        className="btn btn-secondary btn-sm filter-toggle"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
      >
        筛选
        {activeCount > 0 && <span className="filter-count">{activeCount}</span>}
      </button>
      {open && <div className="filter-panel">{children}</div>}
    </>
  );
}

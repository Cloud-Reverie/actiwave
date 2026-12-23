"use client";

/**
 * 概览右上角:「试玩」和「更多」。主按钮在「下一步」卡片上(ADR-094),这里不再放一个;
 * 「更多」里是回到上次编辑的地方(本机记录,见 lib/last-edit.ts)和导出 / 导入剧本。
 */
import Link from "next/link";
import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { IconPlay } from "@/components/icons";
import { ExportScriptButton, ImportScriptButton } from "@/components/script-io";
import { lastEditOf, type EditPlace } from "@/lib/last-edit";

export function OverviewActions({ projectId, title, revision }: { projectId: string; title: string; revision: number }) {
  const base = `/create/projects/${projectId}`;
  // 本机记录只在浏览器里读,首屏先给默认去处(剧情),避免水合不一致
  const [place, setPlace] = useState<EditPlace>({ href: `${base}/graph`, label: "剧情" });
  useEffect(() => setPlace(lastEditOf(projectId)), [projectId]);
  return (
    <div className="overview-actions">
      <MoreMenu>
        <Link className="menu-item" href={place.href}>
          继续上次编辑：{place.label}
        </Link>
        <ExportScriptButton projectId={projectId} title={title} className="menu-item" />
        <ImportScriptButton mode="overwrite" projectId={projectId} revision={revision} className="menu-item" />
      </MoreMenu>
      <Link className="btn btn-secondary" href={`${base}/play`}>
        <IconPlay size={14} aria-hidden /> 试玩
      </Link>
    </div>
  );
}

/** 「更多」下拉:点外面或按 Esc 收起。菜单项一直挂着(只是隐藏),导入剧本的确认弹窗才不会跟着菜单一起卸载。 */
function MoreMenu({ children }: { children: ReactNode }) {
  const [open, setOpen] = useState(false);
  const panelId = useId();
  const root = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!open) return;
    const onDown = (e: PointerEvent) => {
      if (root.current && !root.current.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      setOpen(false);
      trigger.current?.focus();
    };
    document.addEventListener("pointerdown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("pointerdown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);
  return (
    <div ref={root} className={`more-menu${open ? " menu-open" : ""}`}>
      <button
        ref={trigger}
        type="button"
        className="btn btn-secondary"
        aria-expanded={open}
        aria-controls={panelId}
        onClick={() => setOpen((v) => !v)}
      >
        更多 <span className="caret" aria-hidden>▾</span>
      </button>
      <div id={panelId} className="more-menu-panel" role="group" aria-label="更多操作" hidden={!open}>
        {children}
      </div>
    </div>
  );
}

"use client";

/** 「小秘书」后台各页共用的页签:设置、对话记录(审计,ADR-090) */
import Link from "next/link";

export type AssistantTab = "settings" | "runs";

const TABS: { key: AssistantTab; label: string; href: string }[] = [
  { key: "settings", label: "设置", href: "/admin/llm/assistant" },
  { key: "runs", label: "对话记录", href: "/admin/llm/assistant/runs" },
];

export const ASSISTANT_TITLE = "小秘书";

export function AssistantTabs({ active }: { active: AssistantTab }) {
  return (
    <nav className="usage-tabs" aria-label="小秘书">
      {TABS.map((t) => (
        <Link key={t.key} href={t.href} className={t.key === active ? "active" : undefined} aria-current={t.key === active ? "page" : undefined}>
          {t.label}
        </Link>
      ))}
    </nav>
  );
}

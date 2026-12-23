"use client";

/** 「小秘书」后台各页共用的页签:设置、对话记录(审计,ADR-090)、没答上来的问题(ADR-094) */
import { Tabs } from "@/components/tabs";

export type AssistantTab = "settings" | "runs" | "questions";

const TABS: { key: AssistantTab; label: string; href: string }[] = [
  { key: "settings", label: "设置", href: "/admin/llm/assistant" },
  { key: "runs", label: "对话记录", href: "/admin/llm/assistant/runs" },
  { key: "questions", label: "没答上来的问题", href: "/admin/llm/assistant/questions" },
];

export const ASSISTANT_TITLE = "小秘书";

export function AssistantTabs({ active }: { active: AssistantTab }) {
  return (
    <Tabs className="usage-tabs" variant="line" label="小秘书" value={active} items={TABS.map((t) => ({ value: t.key, label: t.label, href: t.href }))} />
  );
}

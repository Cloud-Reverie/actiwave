"use client";

import { useAssistantChanges } from "@actiwave/api/react";
import { SidebarShell } from "@/components/sidebar-shell";

const I = ({ d }: { d: string }) => (
  <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
    <path d={d} />
  </svg>
);

/** 小秘书区的左侧栏;「改动记录」后面标出待确认的批数 */
export function AssistantSidebar() {
  const pending = useAssistantChanges({ status: "pending", pageSize: 1 }).data?.counts.pending ?? 0;
  return (
    <SidebarShell
      areaName="小秘书"
      items={[
        { label: "概览", href: "/assistant", matchPrefix: "/assistant", live: true, icon: <I d="M4 11.5 12 5l8 6.5V19a1 1 0 0 1-1 1h-4.5v-5h-5v5H5a1 1 0 0 1-1-1Z" />, short: "概览" },
        { label: "对话", href: "/assistant/threads", matchPrefix: "/assistant/threads", live: true, icon: <I d="M5 5.5h14v9.5h-7.5L7 18.5V15H5Z" />, short: "对话" },
        {
          label: "改动记录",
          href: "/assistant/changes",
          matchPrefix: "/assistant/changes",
          live: true,
          icon: <I d="M12 7v5l3 2M4.5 12a7.5 7.5 0 1 0 2.2-5.3M4.5 4.5v3h3" />,
          short: "改动",
          badge: pending > 0 ? (
            <span className="menu-credits" title={`${pending} 批改动待确认`}>
              {pending}
            </span>
          ) : undefined,
        },
        { label: "创作备忘", href: "/assistant/memos", matchPrefix: "/assistant/memos", live: true, icon: <I d="M7 4h10v16l-5-3-5 3ZM10 8.5h4" />, short: "备忘" },
        { label: "人设", href: "/assistant/persona", matchPrefix: "/assistant/persona", live: true, icon: <I d="M12 12a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7ZM5 20c.8-3.6 3.6-5.5 7-5.5s6.2 1.9 7 5.5" />, short: "人设" },
        { label: "用量", href: "/assistant/usage", matchPrefix: "/assistant/usage", live: true, icon: <I d="M4 20h16M7 16v-4M12 16V7M17 16v-7" />, short: "用量" },
        { label: "设置", href: "/assistant/settings", matchPrefix: "/assistant/settings", live: true, icon: <I d="M12 9.5a2.5 2.5 0 1 0 0 5 2.5 2.5 0 0 0 0-5ZM4.5 12h2M17.5 12h2M12 4.5v2M12 17.5v2M6.7 6.7l1.4 1.4M15.9 15.9l1.4 1.4M6.7 17.3l1.4-1.4M15.9 8.1l1.4-1.4" />, short: "设置" },
      ]}
    />
  );
}

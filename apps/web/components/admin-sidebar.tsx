"use client";

import { SidebarShell } from "./sidebar-shell";

/** 管理端侧边栏:配置即用(壳在 sidebar-shell.tsx,折叠/记忆/选中态全部共享) */

const ICONS = {
  users: (
    <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <circle cx="9" cy="8" r="3.2" />
      <path d="M3.5 19c.6-3 2.8-4.6 5.5-4.6s4.9 1.6 5.5 4.6" />
      <path d="M15.5 5.4a3.2 3.2 0 0 1 0 5.7" />
      <path d="M17.6 14.9c1.7.6 2.7 1.9 3.1 3.6" />
    </svg>
  ),
  roles: (
    <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <path d="M12 3.2 5 5.8v5c0 4.4 3 7.6 7 9 4-1.4 7-4.6 7-9v-5L12 3.2Z" />
      <path d="M9.2 11.6l2 2 3.6-3.8" />
    </svg>
  ),
  review: (
    <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <path d="M4 5.5h16v10.5H9.5L5 19.5V16H4Z" />
      <path d="M8 9.5h8M8 12.5h5" />
    </svg>
  ),
  llm: (
    <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <path d="M12 4v3M6.5 6.5l2 2M17.5 6.5l-2 2" />
      <circle cx="12" cy="13" r="4.5" />
      <path d="M12 11.2v1.8l1.3 1.2" />
    </svg>
  ),
  // 渠道:插头
  channels: (
    <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <path d="M9 3.5v4M15 3.5v4" />
      <path d="M6.5 7.5h11v3.5a5.5 5.5 0 0 1-11 0Z" />
      <path d="M12 16.5v4" />
    </svg>
  ),
  // 技能:拼图块
  skills: (
    <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <path d="M5 9h3.2a2 2 0 1 1 3.6 0H15v3.2a2 2 0 1 1 0 3.6V19H5Z" />
    </svg>
  ),
  // 路由:分岔箭头
  routes: (
    <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <circle cx="6" cy="18" r="2" />
      <path d="M6 16V9a3 3 0 0 1 3-3h9M15 3l3 3-3 3" />
      <path d="M6 12h8a3 3 0 0 1 3 3v3M14.5 16.5 17 19l2.5-2.5" />
    </svg>
  ),
  // 用量流水:柱状图
  usage: (
    <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <path d="M4 20h16" />
      <path d="M7 16v-4M12 16V7M17 16v-7" />
    </svg>
  ),
  ops: (
    <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <rect x="3.5" y="7" width="12" height="9.5" rx="1.5" />
      <path d="M15.5 10.5 20.5 8v7.5l-5-2.5" />
    </svg>
  ),
  monitor: (
    <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <path d="M3.5 12.5h3l2.5-6 3 12 2.5-6h6" />
    </svg>
  ),
};

export function AdminSidebar() {
  return (
    <SidebarShell
      areaName="平台管理"
      items={[
        { label: "用户管理", short: "用户", href: "/admin/users", matchPrefix: "/admin/users", live: true, icon: ICONS.users },
        { label: "角色管理", short: "角色", href: "/admin/roles", matchPrefix: "/admin/roles", live: true, icon: ICONS.roles },
        { label: "渠道", short: "渠道", href: "/admin/llm/channels", matchPrefix: "/admin/llm/channels", live: true, icon: ICONS.channels },
        { label: "模型", short: "模型", href: "/admin/llm/models", matchPrefix: "/admin/llm/models", live: true, icon: ICONS.llm },
        { label: "Skill 管理", short: "技能", href: "/admin/llm/skills", matchPrefix: "/admin/llm/skills", live: true, icon: ICONS.skills },
        { label: "路由管理", short: "路由", href: "/admin/llm/routes", matchPrefix: "/admin/llm/routes", live: true, icon: ICONS.routes },
        { label: "用量流水", short: "用量", href: "/admin/llm/usage", matchPrefix: "/admin/llm/usage", live: true, icon: ICONS.usage },
        { label: "服务监控", short: "监控", href: "/admin/monitor", matchPrefix: "/admin/monitor", live: true, icon: ICONS.monitor },
        { label: "举报处理", short: "举报", href: "/admin/reports", matchPrefix: "/admin/reports", live: true, icon: ICONS.review },
        { label: "运营工具", short: "运营", matchPrefix: "/admin/ops", live: false, icon: ICONS.ops },
      ]}
    />
  );
}

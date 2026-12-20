import type { ReactNode } from "react";

/**
 * 侧栏与手机底栏共用的导航图标:每个入口一个独立图标,两处同名入口用同一个(UI 巡检 2026-12-12)。
 * 线条图标,描边跟随文字颜色;size 侧栏 16、底栏 20。
 */
export type NavIconName =
  | "discover"
  | "projects"
  | "tasks"
  | "quota"
  | "own-models"
  | "assets"
  | "templates"
  | "overview"
  | "structure"
  | "codex"
  | "graph"
  | "frames"
  | "paths"
  | "translate"
  | "publish";

const PATHS: Record<NavIconName, ReactNode> = {
  // 发现作品:指南针
  discover: (
    <>
      <circle cx="12" cy="12" r="8" />
      <path d="m15 9-1.8 4.2L9 15l1.8-4.2Z" />
    </>
  ),
  // 我的作品:一摞卡片
  projects: (
    <>
      <rect x="4" y="7" width="13" height="13" rx="2" />
      <path d="M8 4h10a2 2 0 0 1 2 2v10" />
    </>
  ),
  // 任务队列:清单 + 时钟
  tasks: (
    <>
      <path d="M4.5 6.5h9M4.5 12h7M4.5 17.5h5" />
      <circle cx="17.5" cy="15.5" r="4" />
      <path d="M17.5 13.7v1.8l1.3.9" />
    </>
  ),
  // 我的额度:一摞硬币
  quota: (
    <>
      <ellipse cx="12" cy="6.5" rx="6.5" ry="2.5" />
      <path d="M5.5 6.5v5c0 1.4 2.9 2.5 6.5 2.5s6.5-1.1 6.5-2.5v-5" />
      <path d="M5.5 11.5v5c0 1.4 2.9 2.5 6.5 2.5s6.5-1.1 6.5-2.5v-5" />
    </>
  ),
  // 自带模型:插头
  "own-models": (
    <>
      <path d="M9 3.5v4M15 3.5v4" />
      <path d="M6.5 7.5h11v3a5.5 5.5 0 0 1-11 0Z" />
      <path d="M12 16v4.5" />
    </>
  ),
  // 资产库:图片 + 文件夹
  assets: (
    <>
      <path d="M3.5 7.5a2 2 0 0 1 2-2h4l2 2h7a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2h-13a2 2 0 0 1-2-2Z" />
      <path d="m7 16 3-3 2.5 2.5L15 13l2.5 3" />
    </>
  ),
  // 设定集模板:书
  templates: (
    <>
      <path d="M5 4.5h11.5a2 2 0 0 1 2 2V19.5H7a2 2 0 0 1-2-2V4.5Z" />
      <path d="M5 17.5a2 2 0 0 1 2-2h11.5" />
    </>
  ),
  // 作品概览:仪表盘
  overview: (
    <>
      <rect x="4" y="4" width="16" height="16" rx="3" />
      <path d="M8 9h8M8 13h5" />
    </>
  ),
  // 作品结构:层级树
  structure: (
    <>
      <rect x="9" y="3.5" width="6" height="4.5" rx="1" />
      <rect x="3.5" y="16" width="6" height="4.5" rx="1" />
      <rect x="14.5" y="16" width="6" height="4.5" rx="1" />
      <path d="M12 8v4M6.5 16v-2a2 2 0 0 1 2-2h7a2 2 0 0 1 2 2v2" />
    </>
  ),
  // 人物与场景:人像
  codex: (
    <>
      <circle cx="12" cy="8" r="3.5" />
      <path d="M5 20c1.5-4 4-6 7-6s5.5 2 7 6" />
    </>
  ),
  // 剧情分支:分叉的节点
  graph: (
    <>
      <circle cx="6" cy="6" r="2.2" />
      <circle cx="18" cy="9" r="2.2" />
      <circle cx="12" cy="18" r="2.2" />
      <path d="M8 7l8 1.5M7 8l4 8M17 11l-4 5" />
    </>
  ),
  // 首帧墙:四宫格
  frames: (
    <>
      <rect x="3.5" y="5" width="7.5" height="6" rx="1.2" />
      <rect x="13" y="5" width="7.5" height="6" rx="1.2" />
      <rect x="3.5" y="13" width="7.5" height="6" rx="1.2" />
      <rect x="13" y="13" width="7.5" height="6" rx="1.2" />
    </>
  ),
  // 路径表:起点到多个终点的路线
  paths: (
    <>
      <circle cx="5" cy="12" r="2" />
      <path d="M7 12h3c2 0 2.5-5 5-5h2M10 12c2 0 2.5 5 5 5h2" />
      <path d="m17 5 2 2-2 2M17 15l2 2-2 2" />
    </>
  ),
  // 翻译:文 / A
  translate: (
    <>
      <path d="M4 6h9M8.5 4v2M6 6c.5 3 2.5 5.5 5 7M11 6c-.7 3.2-3 6-6.5 7.5" />
      <path d="M12.5 20l3.5-8 3.5 8M13.6 17.5h4.8" />
    </>
  ),
  // 发布作品:向上的箭头
  publish: <path d="M12 16V4M7 9l5-5 5 5M5 20h14" />,
};

export function NavIcon({ name, size = 16 }: { name: NavIconName; size?: number }) {
  return (
    <svg
      viewBox="0 0 24 24"
      width={size}
      height={size}
      fill="none"
      stroke="currentColor"
      strokeWidth={size > 16 ? 1.9 : 1.8}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden
    >
      {PATHS[name]}
    </svg>
  );
}

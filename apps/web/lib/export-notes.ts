import type { ExportTarget } from "@actiwave/api";

/** 导出的应用第一次打开时会遇到什么、怎么办(写给创作者;玩家看的在 work-download-button.tsx) */
export const EXPORT_OPEN_NOTE: Record<ExportTarget, string> = {
  "macos-app": "提示「已损坏」或打不开时，在终端运行 xattr -cr 加上应用的路径，再打开",
  "windows-app": "没有签名：Windows 可能提示「已保护你的电脑」，点「更多信息」再点「仍要运行」",
  "android-app": "发到安卓手机上点开就能装（安卓 7 以上）；手机不让装时，按提示允许安装未知来源的应用",
};

import type { Viewport } from "next";
import type { ReactNode } from "react";

/** 播放页铺满全面屏,播放器自行用 env(safe-area-inset-*) 让开刘海与横条(ADR-047 手机横屏) */
export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
};

export default function PlayLayout({ children }: { children: ReactNode }) {
  return children;
}

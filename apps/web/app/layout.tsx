import type { Metadata, Viewport } from "next";
import { ViewTransitions } from "next-view-transitions";
import type { ReactNode } from "react";
import { SearchOnlyPopstateGuard } from "@/components/popstate-guard";
import { SiteFrame } from "@/components/site-frame";
import { Providers } from "./providers";
import "./globals.css";

export const metadata: Metadata = {
  title: "凌波 ActiWave · AI原生互动影游创作平台",
  description:
    "凌波逐浪，梦起千章。Act on waves, where stories rise. AI原生互动影游创作平台。",
  icons: {
    icon: [
      { url: "/brand/favicon.svg", type: "image/svg+xml" },
      { url: "/brand/favicon-32.png", sizes: "32x32", type: "image/png" },
      { url: "/brand/favicon-16.png", sizes: "16x16", type: "image/png" },
    ],
    apple: [
      { url: "/brand/app-icon-180.png", sizes: "180x180", type: "image/png" },
    ],
  },
};

/** 全站铺满全面屏,外壳用 env(safe-area-inset-*) 让开刘海与横条;软键盘弹出时缩内容区(ADR-052) */
export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
  interactiveWidget: "resizes-content",
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <ViewTransitions>
      <html lang="zh-CN">
        <body>
          <SearchOnlyPopstateGuard />
          <Providers>
            <SiteFrame>{children}</SiteFrame>
          </Providers>
        </body>
      </html>
    </ViewTransitions>
  );
}

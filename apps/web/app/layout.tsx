import type { Metadata } from "next";
import { ViewTransitions } from "next-view-transitions";
import type { ReactNode } from "react";
import { SiteHeader } from "@/components/site-header";
import { SiteFooter } from "@/components/site-footer";
import { Providers } from "./providers";
import "./globals.css";

export const metadata: Metadata = {
  title: "凌波 ActiWave · AI原生互动影游创作平台",
  description: "凌波逐浪,梦起千章。Act on waves, where stories rise. AI原生互动影游创作平台。",
  icons: {
    icon: [
      { url: "/icon.svg", type: "image/svg+xml" },
      { url: "/favicon-32.png", sizes: "32x32", type: "image/png" },
      { url: "/favicon-16.png", sizes: "16x16", type: "image/png" },
    ],
    apple: [{ url: "/icon-192.png", sizes: "192x192", type: "image/png" }],
  },
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <ViewTransitions>
      <html lang="zh-CN">
        <body>
          <Providers>
            <SiteHeader />
            {children}
            <SiteFooter />
          </Providers>
        </body>
      </html>
    </ViewTransitions>
  );
}

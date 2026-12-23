import type { ReactNode } from "react";
import { WikiAssistant } from "@/components/wiki/wiki-ask";
import { WikiBar, WikiSidebar } from "@/components/wiki/wiki-nav";

/** 凌波 Wiki(ADR-094):不登录也能看;文章页左边是目录,手机上顶栏换成 Wiki 自己的一行 */
export default function WikiLayout({ children }: { children: ReactNode }) {
  return (
    <>
      <WikiBar />
      <div className="admin-shell wiki-shell">
        <WikiSidebar />
        {children}
        <WikiAssistant />
      </div>
    </>
  );
}

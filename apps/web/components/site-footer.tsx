"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { isImmersivePath } from "@/lib/immersive";

/**
 * 全站页脚(ADR-037):品牌 slogan 露出。沉浸式路由(画布/播放)不渲染。
 * body 为 flex-column,本组件 margin-top:auto 钉底。
 */
export function SiteFooter() {
  if (isImmersivePath(usePathname())) return null;
  return (
    <footer className="site-footer">
      <span>© 2026 ActiWave · 凌波</span>
      <span className="ft-slogan">凌波逐浪，梦起千章</span>
      <span className="spacer" />
      <Link href="/wiki">帮助</Link>
      <Link href="/privacy">游玩数据说明</Link>
      <span className="ft-domain">actiwave.ai</span>
    </footer>
  );
}

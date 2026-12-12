"use client";

import { meQueryKey } from "@actiwave/api/react";
import { useQueryClient } from "@tanstack/react-query";
import { useRouter } from "next/navigation";
import { tokenStore } from "./token";
import { confirmNavigation } from "./unsaved-changes";

/** 退出登录(顶栏用户菜单):有未保存的修改先确认;清 me 缓存,免得下次登录短暂显示上一个用户 */
export function useLogout() {
  const qc = useQueryClient();
  const router = useRouter();
  return async () => {
    if (!(await confirmNavigation())) return;
    tokenStore.clear();
    qc.removeQueries({ queryKey: meQueryKey });
    router.replace("/login");
  };
}

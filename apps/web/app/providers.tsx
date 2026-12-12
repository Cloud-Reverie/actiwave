"use client";

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { configureApi } from "@actiwave/api/client";
import { installFriendlyZodMessages } from "@actiwave/api";
import { useState, type ReactNode } from "react";
import { tokenStore } from "@/lib/token";
import { currentPath, loginHref } from "@/lib/login-redirect";

// 表单校验没写自定义文案时用中文兜底,不显示 zod 默认英文
installFriendlyZodMessages();

// 同源 /api:开发态由 Next rewrites 代理到 :3001,生产由 nginx 反代
configureApi({
  baseUrl: "",
  getToken: () => tokenStore.get(),
  onUnauthorized: () => {
    tokenStore.clear();
    if (location.pathname !== "/login") location.assign(loginHref(currentPath()));
  },
});

export function Providers({ children }: { children: ReactNode }) {
  const [queryClient] = useState(
    () =>
      new QueryClient({
        defaultOptions: {
          queries: { retry: false, refetchOnWindowFocus: false },
        },
      }),
  );
  return (
    <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
  );
}

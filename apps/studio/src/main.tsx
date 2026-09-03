import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { configureApi } from "@qianmu/api";
import { tokenStore } from "./lib/token";
import { App } from "./App";
import "./styles.css";

// 同源 /api:开发态由 vite 代理到 :3001,生产由 nginx 反代,client 无环境分支
configureApi({
  baseUrl: "",
  getToken: () => tokenStore.get(),
  onUnauthorized: () => {
    tokenStore.clear();
    if (location.pathname !== "/login") location.assign("/login");
  },
});

const queryClient = new QueryClient({
  defaultOptions: {
    queries: { retry: false, refetchOnWindowFocus: false },
  },
});

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <App />
    </QueryClientProvider>
  </StrictMode>,
);

import { useSyncExternalStore } from "react";

/**
 * accessToken 存储:localStorage + 订阅通知。
 * 三态:undefined = 服务端/水合中(不可决策);null = 确实未登录;string = 已登录。
 * MVP 阶段接受 XSS 权衡;M1 上 refresh 双令牌时换 httpOnly cookie。
 */
const KEY = "actiwave.token";

let token: string | null = null;
const listeners = new Set<() => void>();

if (typeof window !== "undefined") {
  token = localStorage.getItem(KEY);
}

function emit(): void {
  for (const listener of listeners) listener();
}

export const tokenStore = {
  get: (): string | null => token,
  set(value: string): void {
    token = value;
    localStorage.setItem(KEY, value);
    emit();
  },
  clear(): void {
    token = null;
    localStorage.removeItem(KEY);
    emit();
  },
  subscribe(listener: () => void): () => void {
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  },
};

export function useToken(): string | null | undefined {
  return useSyncExternalStore(
    tokenStore.subscribe,
    tokenStore.get,
    () => undefined,
  );
}

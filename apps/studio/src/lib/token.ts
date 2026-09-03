import { useSyncExternalStore } from "react";

/**
 * accessToken 存储:localStorage + 订阅通知。
 * MVP 阶段接受 XSS 权衡;M1 上 refresh 双令牌时换 httpOnly cookie,
 * 届时此模块收敛为向 server 侧取态的桥(getToken 注入点不变)。
 */
const KEY = "qianmu.token";

let token: string | null = localStorage.getItem(KEY);
const listeners = new Set<() => void>();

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

export function useToken(): string | null {
  return useSyncExternalStore(tokenStore.subscribe, tokenStore.get, () => null);
}

import {
  useMutation,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import { api } from "./client";
import type {
  LoginInput,
  RegisterInput,
  UpdateMeInput,
} from "./contract";

export const meQueryKey = ["me"] as const;

/** 当前登录用户;enabled 由应用按"是否有 token"控制,避免登出态 401 */
export function useMe(enabled = true) {
  return useQuery({
    queryKey: meQueryKey,
    queryFn: () => api.me(),
    enabled,
    retry: false,
    staleTime: 60_000,
  });
}

export function useRegister() {
  return useMutation({
    mutationFn: (input: RegisterInput) => api.register(input),
  });
}

export function useLogin() {
  return useMutation({
    mutationFn: (input: LoginInput) => api.login(input),
  });
}

/** 自助开通创作者,成功后更新 me 缓存 */
export function useBecomeCreator() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: () => api.becomeCreator(),
    onSuccess: (user) => qc.setQueryData(meQueryKey, user),
  });
}

/** 改资料成功后直接更新 me 缓存,无需失效重取 */
export function useUpdateMe() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (patch: UpdateMeInput) => api.updateMe(patch),
    onSuccess: (user) => qc.setQueryData(meQueryKey, user),
  });
}

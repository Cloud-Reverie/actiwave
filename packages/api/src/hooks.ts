import {
  useMutation,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import { api } from "./client";
import type {
  AdminCreateUserInput,
  AdminUpdateUserInput,
  LoginInput,
  RegisterInput,
  UpdateMeInput,
} from "./contract";

export const meQueryKey = ["me"] as const;
/** 管理端用户域公共前缀:失效它即同时刷新列表与详情 */
export const adminUsersQueryRoot = ["admin", "users"] as const;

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
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: RegisterInput) => api.register(input),
    // 换了 token 必须同步换 me 缓存,否则账号页短时间内仍显示上一个用户
    onSuccess: (result) => qc.setQueryData(meQueryKey, result.user),
  });
}

export function useLogin() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: LoginInput) => api.login(input),
    onSuccess: (result) => qc.setQueryData(meQueryKey, result.user),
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

// ---------- 管理端(admin:user:manage) ----------

export function useAdminUsers(page: number, pageSize = 10) {
  return useQuery({
    queryKey: [...adminUsersQueryRoot, { page, pageSize }],
    queryFn: () => api.adminUsers({ page, pageSize }),
  });
}

export function useAdminUser(id: string) {
  return useQuery({
    queryKey: [...adminUsersQueryRoot, id],
    queryFn: () => api.adminUser(id),
    enabled: id.length > 0,
  });
}

function useInvalidateAdminUsers() {
  const qc = useQueryClient();
  return () => qc.invalidateQueries({ queryKey: adminUsersQueryRoot });
}

export function useAdminCreateUser() {
  const invalidate = useInvalidateAdminUsers();
  return useMutation({
    mutationFn: (input: AdminCreateUserInput) => api.adminCreateUser(input),
    onSuccess: invalidate,
  });
}

export function useAdminUpdateUser() {
  const invalidate = useInvalidateAdminUsers();
  return useMutation({
    mutationFn: ({ id, patch }: { id: string; patch: AdminUpdateUserInput }) =>
      api.adminUpdateUser(id, patch),
    onSuccess: invalidate,
  });
}

export function useAdminDeleteUser() {
  const invalidate = useInvalidateAdminUsers();
  return useMutation({
    mutationFn: (id: string) => api.adminDeleteUser(id),
    onSuccess: invalidate,
  });
}

// ---------- 管理端角色(admin:role:manage) ----------

export const adminRolesQueryRoot = ["admin", "roles"] as const;

export function useAdminRoles() {
  return useQuery({
    queryKey: adminRolesQueryRoot,
    queryFn: () => api.adminRoles(),
  });
}

export function useAdminRole(key: string) {
  return useQuery({
    queryKey: [...adminRolesQueryRoot, key],
    queryFn: () => api.adminRole(key),
    enabled: key.length > 0,
  });
}

export function useAdminUpdateRole() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ key, name }: { key: string; name: string }) =>
      api.adminUpdateRole(key, { name }),
    onSuccess: () => qc.invalidateQueries({ queryKey: adminRolesQueryRoot }),
  });
}

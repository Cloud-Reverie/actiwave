export const API_PREFIX = "/api";

export const apiPaths = {
  register: `${API_PREFIX}/auth/register`,
  login: `${API_PREFIX}/auth/login`,
  me: `${API_PREFIX}/users/me`,
  becomeCreator: `${API_PREFIX}/users/me/become-creator`,
  adminUsers: `${API_PREFIX}/admin/users`,
  adminUser: (id: string) => `${API_PREFIX}/admin/users/${id}`,
} as const;

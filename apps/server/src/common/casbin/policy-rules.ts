/**
 * 初始路径规则(种子写入 casbin_rule 表;迁移 0001/0002 亦含同款幂等种子)。
 * keyMatch2 通配:* 匹配任意后续段(:param 匹配单段参数)指路径 obj 里的通配;
 * 规则主体(sub)一律是具体角色——不用 * 主体,角色管理页即权限完整真相(ADR-010)。
 *
 * 授权语义(ADR-009 权限金字塔 + ADR-010 权限所见即所得):
 * - 默认拒绝——未命中 allow 的请求一律拒绝,"禁用某区"无需显式 deny;
 * - 一切规则都挂在可见的角色名下;无任何角色的账号无任何 API 权限;
 * - 登录自助能力挂 user 底层:注册即 user,creator/admin 经层级继承到;
 * - 角色层级见 ROLE_HIERARCHY,新模块规则挂对应层,上层自动继承;
 * - deny 规则用于特例豁免(如封禁某能力),当前无场景。
 */
export interface PolicyRule {
  sub: string;
  obj: string;
  act: string;
  eft: "allow" | "deny";
}

export const INITIAL_POLICY_RULES: PolicyRule[] = [
  // 金字塔顶层:admin 通配全部(含未来新模块,无需逐模块授权)
  { sub: "admin", obj: "*", act: "*", eft: "allow" },
  // 登录自助能力挂 user 底层(注册即 user,所有角色经层级继承到)
  { sub: "user", obj: "/api/users/me", act: "*", eft: "allow" },
  { sub: "user", obj: "/api/users/me/become-creator", act: "*", eft: "allow" },
];

/**
 * 角色层级:g(子, 父) = 子继承父的全部规则。
 * admin ⊇ creator ⊇ user;creator 专属规则(如未来的 /api/projects/*)
 * 挂 creator,user 不继承;admin 经层级与通配双重覆盖。
 */
export const ROLE_HIERARCHY: Array<[childRole: string, parentRole: string]> = [
  ["creator", "user"],
  ["admin", "creator"],
];

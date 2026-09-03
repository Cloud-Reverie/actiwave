/**
 * 初始路径规则(代码事实源,随版本演进;策略行四元组:角色, 路径, 方法, 效果)。
 * keyMatch2 通配:* 匹配任意后续段,:param 匹配单段参数。
 * 授权语义:默认拒绝——未命中任何 allow 规则的一律拒绝;
 * deny 规则(allow=0)一旦命中即拒绝,优先于 allow。
 */
export interface PolicyRule {
  sub: string;
  obj: string;
  act: string;
  eft: "allow" | "deny";
}

export const INITIAL_POLICY_RULES: PolicyRule[] = [
  // 管理端模块:一条规则覆盖全部 /api/admin 子接口(新管理接口自动继承)
  { sub: "admin", obj: "/api/admin/*", act: "*", eft: "allow" },
  // 登录用户的基础自助能力:个人资料与自助开通
  { sub: "*", obj: "/api/users/me", act: "*", eft: "allow" },
  { sub: "*", obj: "/api/users/me/become-creator", act: "*", eft: "allow" },
];

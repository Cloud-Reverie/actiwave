import type { Adapter, Model } from "casbin";
import { eq } from "drizzle-orm";
import { db } from "../../infra/db/client";
import { casbinRule, roles, userRoles } from "@qianmu/db";
import { INITIAL_POLICY_RULES, ROLE_HIERARCHY } from "./policy-rules";

/**
 * 自定义 Adapter:
 * - g(用户↔角色)实时读现有表 user_roles(以数据库为事实源,不另建策略表);
 * - p(路径规则)读 casbin_rule 表(管理端规则 CRUD 的存储,种子写入初始规则)。
 * 写方法为 no-op:两个事实源都由业务 API 写库,enforcer.reload() 负责同步。
 */
export class DbBackedAdapter implements Adapter {
  async loadPolicy(model: Model): Promise<void> {
    const gRows = await db
      .select({ userId: userRoles.userId, roleKey: roles.key })
      .from(userRoles)
      .innerJoin(roles, eq(roles.id, userRoles.roleId));
    for (const row of gRows) {
      await model.addPolicy("g", "g", [row.userId, row.roleKey]);
    }
    // 角色层级(ADR-009):admin ⊇ creator ⊇ user,规则向上继承
    for (const [child, parent] of ROLE_HIERARCHY) {
      await model.addPolicy("g", "g", [child, parent]);
    }
    const pRows = await db.select().from(casbinRule).where(eq(casbinRule.ptype, "p"));
    for (const row of pRows) {
      await model.addPolicy("p", "p", [
        row.v0,
        row.v1,
        row.v2,
        row.v3 ?? "allow",
      ]);
    }
  }

  async savePolicy(_model: Model): Promise<boolean> {
    return false;
  }

  async addPolicy(_sec: string, _ptype: string, _rule: string[]): Promise<void> {
    // no-op:策略为代码事实源,不做持久化写入
  }

  async removePolicy(_sec: string, _ptype: string, _rule: string[]): Promise<void> {
    // no-op
  }

  async removeFilteredPolicy(
    _sec: string,
    _ptype: string,
    _fieldIndex: number,
    ..._fieldValues: string[]
  ): Promise<void> {
    // no-op
  }
}

import { Injectable } from "@nestjs/common";
import { and, asc, desc, eq, inArray, sql, type SQL } from "drizzle-orm";
import { db } from "../../infra/db/client";
import { casbinRule, roles, userRoles, users, type NewUserRow, type UserRow } from "@actiwave/db";
import { joinNewUserPlan } from "@actiwave/db/credits";

export interface UserWithRoleKeys {
  user: UserRow;
  roleKeys: string[];
}

@Injectable()
export class UsersRepository {
  async findByUsername(username: string): Promise<UserRow | undefined> {
    const [row] = await db
      .select()
      .from(users)
      .where(eq(users.username, username))
      .limit(1);
    return row;
  }

  async findById(id: string): Promise<UserRow | undefined> {
    const [row] = await db.select().from(users).where(eq(users.id, id)).limit(1);
    return row;
  }

  async roleKeysOf(userId: string): Promise<string[]> {
    const rows = await db
      .select({ key: roles.key })
      .from(userRoles)
      .innerJoin(roles, eq(roles.id, userRoles.roleId))
      .where(eq(userRoles.userId, userId));
    return rows.map((r) => r.key);
  }

  /** 事务:建用户并授予角色;角色 key 必须已存在(seed 负责) */
  async createWithRoles(
    user: NewUserRow,
    roleKeys: string[],
  ): Promise<UserWithRoleKeys> {
    return db.transaction(async (tx) => {
      const [row] = await tx.insert(users).values(user).returning();
      if (!row) throw new Error("插入用户失败");

      const roleRows = await tx
        .select({ id: roles.id, key: roles.key })
        .from(roles);
      const byKey = new Map(roleRows.map((r) => [r.key, r.id]));
      const missing = roleKeys.filter((k) => !byKey.has(k));
      if (missing.length > 0) {
        throw new Error(`角色不存在: ${missing.join(", ")}(请先跑 pnpm db:seed)`);
      }

      await tx.insert(userRoles).values(
        roleKeys.map((k) => ({ userId: row.id, roleId: byKey.get(k)! })),
      );
      // 开通创作者 = 加入新用户默认套餐(ADR-085)
      if (roleKeys.includes("creator")) await joinNewUserPlan(tx, row.id, { how: "管理员建号时授予创作者" });
      return { user: row, roleKeys };
    });
  }

  /** 授予角色(幂等);角色 key 必须已存在(seed 负责) */
  async grantRole(userId: string, roleKey: string): Promise<string[]> {
    return db.transaction(async (tx) => {
      const [role] = await tx
        .select({ id: roles.id })
        .from(roles)
        .where(eq(roles.key, roleKey))
        .limit(1);
      if (!role) {
        throw new Error(`角色不存在: ${roleKey}(请先跑 pnpm db:seed)`);
      }
      const granted = await tx
        .insert(userRoles)
        .values({ userId, roleId: role.id })
        .onConflictDoNothing()
        .returning({ userId: userRoles.userId });
      // 开通创作者 = 加入新用户默认套餐(ADR-085);已经是创作者的不动
      if (roleKey === "creator" && granted.length) await joinNewUserPlan(tx, userId, { actorId: userId, how: "用邀请码开通创作者" });
      const rows = await tx
        .select({ key: roles.key })
        .from(userRoles)
        .innerJoin(roles, eq(roles.id, userRoles.roleId))
        .where(eq(userRoles.userId, userId));
      return rows.map((r) => r.key);
    });
  }

  async updateProfile(
    id: string,
    patch: Partial<Pick<UserRow, "nickname" | "avatarUrl" | "gender">>,
  ): Promise<UserRow | undefined> {
    const [row] = await db
      .update(users)
      .set({ ...patch, updatedAt: new Date() })
      .where(eq(users.id, id))
      .returning();
    return row;
  }

  async findRoleByKey(
    key: string,
  ): Promise<{ key: string; name: string; isSystem: boolean } | undefined> {
    const [row] = await db
      .select({ key: roles.key, name: roles.name, isSystem: roles.isSystem })
      .from(roles)
      .where(eq(roles.key, key))
      .limit(1);
    return row;
  }

  /** 找出不存在于 roles 表的 key(动态 RBAC:角色 key 为数据,调用方须自行校验) */
  async findMissingRoleKeys(roleKeys: string[]): Promise<string[]> {
    if (roleKeys.length === 0) return [];
    const rows = await db.select({ key: roles.key }).from(roles);
    const known = new Set(rows.map((r) => r.key));
    return roleKeys.filter((k) => !known.has(k));
  }

  /** 整体替换用户的角色集合(事务);角色 key 必须已存在(seed 负责) */
  async setRoles(userId: string, roleKeys: string[]): Promise<string[]> {
    return db.transaction(async (tx) => {
      const roleRows = await tx.select({ id: roles.id, key: roles.key }).from(roles);
      const byKey = new Map(roleRows.map((r) => [r.key, r.id]));
      const missing = roleKeys.filter((k) => !byKey.has(k));
      if (missing.length > 0) {
        throw new Error(`角色不存在: ${missing.join(", ")}(请先跑 pnpm db:seed)`);
      }
      const wasCreator = (await tx.select({ id: userRoles.roleId }).from(userRoles)
        .where(eq(userRoles.userId, userId))).some((r) => r.id === byKey.get("creator"));
      await tx.delete(userRoles).where(eq(userRoles.userId, userId));
      if (roleKeys.length > 0) {
        await tx
          .insert(userRoles)
          .values(roleKeys.map((k) => ({ userId, roleId: byKey.get(k)! })));
      }
      // 管理员授予创作者 = 加入新用户默认套餐(ADR-085);拿掉创作者时套餐留着(没有角色也调不了生成)
      if (!wasCreator && roleKeys.includes("creator")) await joinNewUserPlan(tx, userId, { how: "管理员授予创作者" });
      return [...roleKeys];
    });
  }

  /** 分页列表(createdAt 降序)+ 用户总数;where 由调用方组装(如过滤模板) */
  async listPaginated(
    page: number,
    pageSize: number,
    where?: SQL | undefined,
  ): Promise<{ rows: UserRow[]; total: number }> {
    const [countRow] = await db
      .select({ count: sql<number>`count(*)`.mapWith(Number) })
      .from(users)
      .where(where);
    const total = countRow?.count ?? 0;
    const rows = await db
      .select()
      .from(users)
      .where(where)
      .orderBy(desc(users.createdAt), asc(users.username))
      .limit(pageSize)
      .offset((page - 1) * pageSize);
    return { rows, total };
  }

  /** 批量取角色 key,返回 userId -> keys */
  async roleKeysOfMany(userIds: string[]): Promise<Map<string, string[]>> {
    const map = new Map<string, string[]>(userIds.map((id) => [id, []]));
    if (userIds.length === 0) return map;
    const rows = await db
      .select({ userId: userRoles.userId, key: roles.key })
      .from(userRoles)
      .innerJoin(roles, eq(roles.id, userRoles.roleId))
      .where(inArray(userRoles.userId, userIds));
    for (const row of rows) map.get(row.userId)?.push(row.key);
    return map;
  }

  /** 登录失败计数/锁定补丁(ADR-041 防爆破);返回 undefined 表示用户不存在 */
  async updateLockout(
    id: string,
    patch: Partial<Pick<UserRow, "loginFailures" | "lockedUntil" | "status">>,
  ): Promise<UserRow | undefined> {
    const [row] = await db
      .update(users)
      .set({ ...patch, updatedAt: new Date() })
      .where(eq(users.id, id))
      .returning();
    return row;
  }

  /** 管理端资料/状态/密码补丁;返回 undefined 表示用户不存在 */
  async adminUpdate(
    id: string,
    patch: Partial<
      Pick<
        UserRow,
        | "nickname"
        | "avatarUrl"
        | "gender"
        | "status"
        | "passwordHash"
        | "loginFailures"
        | "lockedUntil"
      >
    >,
  ): Promise<UserRow | undefined> {
    const [row] = await db
      .update(users)
      .set({ ...patch, updatedAt: new Date() })
      .where(eq(users.id, id))
      .returning();
    return row;
  }

  /** 删除用户;user_roles 由外键级联清除。返回是否确有删除 */
  async deleteById(id: string): Promise<boolean> {
    const rows = await db.delete(users).where(eq(users.id, id)).returning();
    return rows.length > 0;
  }

  // ---------- 角色(动态 RBAC) ----------

  async listRolesWithMeta(): Promise<
    Array<{ key: string; name: string; isSystem: boolean; userCount: number }>
  > {
    return db
      .select({
        key: roles.key,
        name: roles.name,
        isSystem: roles.isSystem,
        userCount: sql<number>`count(${userRoles.userId})`.mapWith(Number),
      })
      .from(roles)
      .leftJoin(userRoles, eq(userRoles.roleId, roles.id))
      .groupBy(roles.id, roles.key, roles.name, roles.isSystem, roles.createdAt)
      .orderBy(asc(roles.createdAt));
  }

  /** 建号即绑 user,故新角色的 userCount 恒为 0 */
  async countUsersOfRole(key: string): Promise<number> {
    const [row] = await db
      .select({ count: sql<number>`count(*)`.mapWith(Number) })
      .from(userRoles)
      .innerJoin(roles, eq(roles.id, userRoles.roleId))
      .where(eq(roles.key, key));
    return row?.count ?? 0;
  }

  async createRole(key: string, name: string): Promise<{ key: string; name: string; isSystem: boolean }> {
    const [row] = await db
      .insert(roles)
      .values({ key, name, isSystem: false })
      .returning({ key: roles.key, name: roles.name, isSystem: roles.isSystem });
    return row!;
  }

  /** 改角色显示名;返回 undefined 表示角色不存在 */
  async updateRoleName(
    key: string,
    name: string,
  ): Promise<{ key: string; name: string; isSystem: boolean } | undefined> {
    const [row] = await db
      .update(roles)
      .set({ name })
      .where(eq(roles.key, key))
      .returning({ key: roles.key, name: roles.name, isSystem: roles.isSystem });
    return row;
  }

  /** 删除角色行及其策略行与层级边(作为子角色/作为父角色);返回是否确有删除 */
  async deleteRole(key: string): Promise<boolean> {
    return db.transaction(async (tx) => {
      await tx.delete(casbinRule).where(eq(casbinRule.v0, key));
      await tx
        .delete(casbinRule)
        .where(and(eq(casbinRule.ptype, "g"), eq(casbinRule.v1, key)));
      const rows = await tx.delete(roles).where(eq(roles.key, key)).returning();
      return rows.length > 0;
    });
  }

  // ---------- 角色层级(casbin_rule,仅 g 行;ADR-011) ----------

  /** 全部层级边(child → parent);防环检查用 */
  async listRoleGraph(): Promise<Array<{ child: string; parent: string }>> {
    return db
      .select({ child: casbinRule.v0, parent: casbinRule.v1 })
      .from(casbinRule)
      .where(eq(casbinRule.ptype, "g"));
  }

  /** 整体替换某角色的直接上级(空数组 = 无继承) */
  async setInheritance(roleKey: string, parents: string[]): Promise<void> {
    await db.transaction(async (tx) => {
      await tx
        .delete(casbinRule)
        .where(and(eq(casbinRule.ptype, "g"), eq(casbinRule.v0, roleKey)));
      if (parents.length > 0) {
        await tx.insert(casbinRule).values(
          parents.map((parent) => ({ ptype: "g", v0: roleKey, v1: parent, v2: "" })),
        );
      }
    });
  }

  // ---------- 路径规则(casbin_rule,仅 p 行) ----------

  async listRulesByRole(
    roleKey: string,
  ): Promise<Array<{ id: string; pattern: string; method: string; effect: "allow" | "deny" }>> {
    const rows = await db
      .select({
        id: casbinRule.id,
        pattern: casbinRule.v1,
        method: casbinRule.v2,
        effect: casbinRule.v3,
      })
      .from(casbinRule)
      .where(and(eq(casbinRule.ptype, "p"), eq(casbinRule.v0, roleKey)))
      .orderBy(asc(casbinRule.id));
    return rows as Array<{
      id: string;
      pattern: string;
      method: string;
      effect: "allow" | "deny";
    }>;
  }

  async findRuleById(ruleId: string): Promise<{
    id: string;
    v0: string;
    pattern: string;
    method: string;
    effect: "allow" | "deny";
  } | undefined> {
    const [row] = await db
      .select({
        id: casbinRule.id,
        v0: casbinRule.v0,
        pattern: casbinRule.v1,
        method: casbinRule.v2,
        effect: casbinRule.v3,
      })
      .from(casbinRule)
      .where(and(eq(casbinRule.id, ruleId), eq(casbinRule.ptype, "p")))
      .limit(1);
    return row as
      | { id: string; v0: string; pattern: string; method: string; effect: "allow" | "deny" }
      | undefined;
  }

  async createRule(
    roleKey: string,
    input: { pattern: string; method: string; effect: "allow" | "deny" },
  ): Promise<{ id: string; pattern: string; method: string; effect: "allow" | "deny" }> {
    const [row] = await db
      .insert(casbinRule)
      .values({
        ptype: "p",
        v0: roleKey,
        v1: input.pattern,
        v2: input.method,
        v3: input.effect,
      })
      .returning({
        id: casbinRule.id,
        pattern: casbinRule.v1,
        method: casbinRule.v2,
        effect: casbinRule.v3,
      });
    return row as { id: string; pattern: string; method: string; effect: "allow" | "deny" };
  }

  /** 整体替换规则内容;返回 undefined 表示规则不存在 */
  async updateRule(
    ruleId: string,
    input: { pattern: string; method: string; effect: "allow" | "deny" },
  ): Promise<{ id: string; pattern: string; method: string; effect: "allow" | "deny" } | undefined> {
    const [row] = await db
      .update(casbinRule)
      .set({ v1: input.pattern, v2: input.method, v3: input.effect })
      .where(and(eq(casbinRule.id, ruleId), eq(casbinRule.ptype, "p")))
      .returning({
        id: casbinRule.id,
        pattern: casbinRule.v1,
        method: casbinRule.v2,
        effect: casbinRule.v3,
      });
    return row as { id: string; pattern: string; method: string; effect: "allow" | "deny" } | undefined;
  }

  async deleteRuleById(ruleId: string): Promise<boolean> {
    const rows = await db
      .delete(casbinRule)
      .where(and(eq(casbinRule.id, ruleId), eq(casbinRule.ptype, "p")))
      .returning();
    return rows.length > 0;
  }
}

import { Injectable } from "@nestjs/common";
import { asc, desc, eq, inArray, sql, type SQL } from "drizzle-orm";
import { db } from "../../infra/db/client";
import { roles, userRoles, users, type NewUserRow, type UserRow } from "@qianmu/db";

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
      await tx
        .insert(userRoles)
        .values({ userId, roleId: role.id })
        .onConflictDoNothing();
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

  /** 角色列表(含每角色用户数;leftJoin 计数,无用户为 0) */
  async listRolesWithCounts(): Promise<
    Array<{ key: string; name: string; userCount: number }>
  > {
    return db
      .select({
        key: roles.key,
        name: roles.name,
        userCount: sql<number>`count(${userRoles.userId})`.mapWith(Number),
      })
      .from(roles)
      .leftJoin(userRoles, eq(userRoles.roleId, roles.id))
      .groupBy(roles.id, roles.key, roles.name, roles.createdAt)
      .orderBy(asc(roles.createdAt));
  }

  async findRoleByKey(key: string): Promise<{ key: string; name: string } | undefined> {
    const [row] = await db
      .select({ key: roles.key, name: roles.name })
      .from(roles)
      .where(eq(roles.key, key))
      .limit(1);
    return row;
  }

  /** 持有该角色的用户数 */
  async countUsersOfRole(key: string): Promise<number> {
    const [row] = await db
      .select({ count: sql<number>`count(*)`.mapWith(Number) })
      .from(userRoles)
      .innerJoin(roles, eq(roles.id, userRoles.roleId))
      .where(eq(roles.key, key));
    return row?.count ?? 0;
  }

  /** 改角色显示名(key 为代码引用,不可变);返回 undefined 表示角色不存在 */
  async updateRoleName(key: string, name: string): Promise<{ key: string; name: string } | undefined> {
    const [row] = await db
      .update(roles)
      .set({ name })
      .where(eq(roles.key, key))
      .returning({ key: roles.key, name: roles.name });
    return row;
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
      await tx.delete(userRoles).where(eq(userRoles.userId, userId));
      if (roleKeys.length > 0) {
        await tx
          .insert(userRoles)
          .values(roleKeys.map((k) => ({ userId, roleId: byKey.get(k)! })));
      }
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

  /** 管理端资料/状态/密码补丁;返回 undefined 表示用户不存在 */
  async adminUpdate(
    id: string,
    patch: Partial<
      Pick<UserRow, "nickname" | "avatarUrl" | "gender" | "status" | "passwordHash">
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
}

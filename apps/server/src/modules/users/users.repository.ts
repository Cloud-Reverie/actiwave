import { Injectable } from "@nestjs/common";
import { eq } from "drizzle-orm";
import { db } from "../../infra/db/client";
import { roles, userRoles, users } from "../../infra/db/schema";
import type { NewUserRow, UserRow } from "../../infra/db/schema";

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
}

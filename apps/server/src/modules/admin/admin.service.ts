import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from "@nestjs/common";
import { hash } from "@node-rs/argon2";
import {
  AdminUserFilterable,
  serializeFilterable,
  type AdminCreateUserInput,
  type AdminUpdateUserInput,
  type AdminUserListQuery,
  type AdminUserPage,
  type PublicUser,
  type RoleCreateInput,
  type RoleKey,
  type RoleRuleCreateInput,
  type RoleRuleUpdateInput,
  type RoleRule,
  type RoleUpdateInput,
  type RoleView,
  type RoleRulesView,
  type InheritedRules,
} from "@actiwave/api";
import { users } from "@actiwave/db";
import { log } from "../../common/log";
import { applyFilters } from "../../infra/db/filters";
import { CasbinService } from "../../common/casbin/casbin.service";
import { UsersRepository } from "../users/users.repository";
import { toPublicUser } from "../users/users.service";

/** 过滤字段白名单 → 存储列映射(与契约 AdminUserFilterField 一致) */
const USER_FILTER_COLUMNS = {
  username: users.username,
  nickname: users.nickname,
  status: users.status,
  gender: users.gender,
} as const;

/**
 * 管理端用户管理:列表/详情/建号/改档(含角色整体替换)/删除。
 * 授权入口在 controller(路由模板由全局 CasbinGuard 判定,策略:/api/admin/* → admin)。
 */
@Injectable()
export class AdminService {
  constructor(
    private readonly usersRepo: UsersRepository,
    private readonly casbin: CasbinService,
  ) {}

  async list(query: AdminUserListQuery): Promise<AdminUserPage> {
    const where = applyFilters(query.filters, USER_FILTER_COLUMNS);
    const { rows, total } = await this.usersRepo.listPaginated(
      query.page,
      query.pageSize,
      where,
    );
    const roleMap = await this.usersRepo.roleKeysOfMany(rows.map((r) => r.id));
    return {
      items: rows.map((row) => toPublicUser(row, roleMap.get(row.id) ?? [])),
      total,
      page: query.page,
      pageSize: query.pageSize,
      availableFilters: serializeFilterable(AdminUserFilterable),
      appliedFilters: query.filters ?? [],
    };
  }

  async get(id: string): Promise<PublicUser> {
    const user = await this.usersRepo.findById(id);
    if (!user) throw new NotFoundException("用户不存在");
    return toPublicUser(user, await this.usersRepo.roleKeysOf(user.id));
  }

  async create(input: AdminCreateUserInput): Promise<PublicUser> {
    if (await this.usersRepo.findByUsername(input.username)) {
      throw new ConflictException("用户名已被占用");
    }
    const roleKeys = input.roles ?? ["user"];
    const missing = await this.usersRepo.findMissingRoleKeys(roleKeys);
    if (missing.length > 0) {
      throw new BadRequestException(`角色不存在:${missing.join(", ")}`);
    }
    const { user, roleKeys: assigned } = await this.usersRepo.createWithRoles(
      {
        username: input.username,
        passwordHash: await hash(input.password),
        nickname: input.nickname ?? input.username,
        avatarUrl: input.avatarUrl ?? null,
        gender: input.gender,
        status: input.status,
      },
      roleKeys,
    );
    await this.casbin.reload();
    return toPublicUser(user, assigned);
  }

  async update(id: string, patch: AdminUpdateUserInput): Promise<PublicUser> {
    const existing = await this.usersRepo.findById(id);
    if (!existing) throw new NotFoundException("用户不存在");

    const fields: Parameters<UsersRepository["adminUpdate"]>[1] = {};
    if (patch.nickname !== undefined) fields.nickname = patch.nickname;
    if (patch.avatarUrl !== undefined) fields.avatarUrl = patch.avatarUrl;
    if (patch.gender !== undefined) fields.gender = patch.gender;
    if (patch.status !== undefined) fields.status = patch.status;
    if (patch.password !== undefined) {
      fields.passwordHash = await hash(patch.password);
    }
    const user =
      Object.keys(fields).length > 0
        ? await this.usersRepo.adminUpdate(id, fields)
        : existing;
    if (patch.roles !== undefined) {
      const missing = await this.usersRepo.findMissingRoleKeys(patch.roles);
      if (missing.length > 0) {
        throw new BadRequestException(`角色不存在:${missing.join(", ")}`);
      }
    }
    // 角色是整体替换语义(以提交内容为准),与资料补丁分开处理
    const roleKeys =
      patch.roles !== undefined
        ? await this.usersRepo.setRoles(id, patch.roles)
        : await this.usersRepo.roleKeysOf(id);
    if (patch.roles !== undefined) await this.casbin.reload();
    return toPublicUser(user!, roleKeys);
  }

  /** 解锁账号(ADR-041):置回 active 并清失败计数/锁定期;对未锁定用户幂等无害 */
  async unlock(id: string): Promise<PublicUser> {
    const user = await this.usersRepo.adminUpdate(id, {
      status: "active",
      loginFailures: 0,
      lockedUntil: null,
    });
    if (!user) throw new NotFoundException("用户不存在");
    log.warn(`管理员解锁用户`, { userId: id, username: user.username });
    return toPublicUser(user, await this.usersRepo.roleKeysOf(id));
  }

  // ---------- 角色管理(动态 RBAC:角色与路径规则均为数据) ----------

  private async toRoleView(row: {
    key: string;
    name: string;
    isSystem: boolean;
    userCount: number;
  }): Promise<RoleView> {
    return {
      key: row.key,
      name: row.name,
      isSystem: row.isSystem,
      userCount: row.userCount,
      inherits: await this.casbin.parentRolesOf(row.key),
    };
  }

  async listRoles(): Promise<RoleView[]> {
    const rows = await this.usersRepo.listRolesWithMeta();
    return Promise.all(rows.map((row) => this.toRoleView(row)));
  }

  async getRole(key: string): Promise<RoleView & { rules: RoleRule[] }> {
    const row = await this.usersRepo.findRoleByKey(key);
    if (!row) throw new NotFoundException("角色不存在");
    return {
      ...(await this.toRoleView({
        ...row,
        userCount: await this.usersRepo.countUsersOfRole(key),
      })),
      rules: await this.usersRepo.listRulesByRole(key),
    };
  }

  async createRole(input: RoleCreateInput): Promise<RoleView> {
    if (await this.usersRepo.findRoleByKey(input.key)) {
      throw new ConflictException("角色标识已被占用");
    }
    const parents = await this.resolveInheritance(input.key, input.inherits);
    const row = await this.usersRepo.createRole(input.key, input.name);
    if (parents.length > 0) {
      await this.usersRepo.setInheritance(row.key, parents);
      await this.casbin.reload();
    }
    return this.toRoleView({ ...row, userCount: 0 });
  }

  async updateRole(
    key: string,
    input: RoleUpdateInput,
  ): Promise<RoleView & { rules: RoleRule[] }> {
    const row = await this.usersRepo.findRoleByKey(key);
    if (!row) throw new NotFoundException("角色不存在");
    let name = row.name;
    if (input.name !== undefined) {
      const updated = await this.usersRepo.updateRoleName(key, input.name);
      if (!updated) throw new NotFoundException("角色不存在");
      name = updated.name;
    }
    if (input.inherits !== undefined) {
      const parents = await this.resolveInheritance(key, input.inherits);
      await this.usersRepo.setInheritance(key, parents);
      await this.casbin.reload(); // 层级是 enforcer 图的一部分,变更须重载
    }
    return {
      ...(await this.toRoleView({
        ...row,
        name,
        userCount: await this.usersRepo.countUsersOfRole(key),
      })),
      rules: await this.usersRepo.listRulesByRole(key),
    };
  }

  /**
   * 校验并规整继承声明:父角色须存在、不得含自身、不得成环
   * (在剔除该角色现有出边后的图上,自各 parent 向上追溯,能回到该角色即成环)。
   */
  private async resolveInheritance(
    roleKey: string,
    parents: string[] | undefined,
  ): Promise<string[]> {
    if (!parents || parents.length === 0) return [];
    const unique = [...new Set(parents)];
    if (unique.includes(roleKey)) {
      throw new BadRequestException("角色不能继承自身");
    }
    for (const parent of unique) {
      if (!(await this.usersRepo.findRoleByKey(parent))) {
        throw new BadRequestException(`继承的目标角色不存在:${parent}`);
      }
    }
    const edges = await this.usersRepo.listRoleGraph();
    const upward = new Map<string, string[]>();
    for (const { child, parent } of edges) {
      if (child === roleKey) continue;
      upward.set(child, [...(upward.get(child) ?? []), parent]);
    }
    const stack = [...unique];
    const seen = new Set<string>();
    while (stack.length > 0) {
      const cur = stack.pop()!;
      if (cur === roleKey) throw new BadRequestException("继承关系成环");
      if (seen.has(cur)) continue;
      seen.add(cur);
      stack.push(...(upward.get(cur) ?? []));
    }
    return unique;
  }

  async removeRole(key: string): Promise<void> {
    const role = await this.usersRepo.findRoleByKey(key);
    if (!role) throw new NotFoundException("角色不存在");
    if (role.isSystem) {
      throw new BadRequestException("系统角色不可删除");
    }
    if ((await this.usersRepo.countUsersOfRole(key)) > 0) {
      throw new BadRequestException("仍有用户绑定该角色,请先在用户管理中移除绑定");
    }
    await this.usersRepo.deleteRole(key);
    await this.casbin.reload();
  }

  // ---------- 角色路径规则 ----------

  private async assertRoleExists(key: string): Promise<void> {
    if (!(await this.usersRepo.findRoleByKey(key))) {
      throw new NotFoundException("角色不存在");
    }
  }

  async listRules(key: string): Promise<RoleRulesView> {
    await this.assertRoleExists(key);
    const rules = await this.usersRepo.listRulesByRole(key);
    // 有效规则 = 自有 + 继承链上各级自有规则(自近及远);继承规则只读,在来源角色页维护
    const inherited: InheritedRules[] = [];
    for (const ancestor of await this.casbin.ancestorRolesOf(key)) {
      inherited.push({
        key: ancestor,
        rules: await this.usersRepo.listRulesByRole(ancestor),
      });
    }
    return { rules, inherited };
  }

  async createRule(
    key: string,
    input: RoleRuleCreateInput,
  ): Promise<RoleRule> {
    await this.assertRoleExists(key);
    const rule = await this.usersRepo.createRule(key, input);
    await this.casbin.reload(); // 策略变更即时生效
    return rule;
  }

  async updateRule(
    key: string,
    ruleId: string,
    input: RoleRuleUpdateInput,
  ): Promise<RoleRule> {
    await this.assertRoleExists(key);
    const rule = await this.usersRepo.updateRule(ruleId, input);
    if (!rule) throw new NotFoundException("规则不存在");
    await this.casbin.reload();
    return rule;
  }

  async deleteRule(key: string, ruleId: string): Promise<void> {
    await this.assertRoleExists(key);
    if (!(await this.usersRepo.deleteRuleById(ruleId))) {
      throw new NotFoundException("规则不存在");
    }
    await this.casbin.reload();
  }

  async remove(id: string, currentUserId: string): Promise<void> {
    if (id === currentUserId) {
      throw new BadRequestException("不能删除当前登录的账号");
    }
    if (!(await this.usersRepo.deleteById(id))) {
      throw new NotFoundException("用户不存在");
    }
    await this.casbin.reload();
  }
}

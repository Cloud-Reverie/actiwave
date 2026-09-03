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
  type RoleKey,
  type RoleUpdateInput,
  type RoleView,
} from "@qianmu/api";
import { users } from "@qianmu/db";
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
    const { user, roleKeys } = await this.usersRepo.createWithRoles(
      {
        username: input.username,
        passwordHash: await hash(input.password),
        nickname: input.nickname ?? input.username,
        avatarUrl: input.avatarUrl ?? null,
        gender: input.gender,
        status: input.status,
      },
      input.roles ?? ["user"],
    );
    await this.casbin.reload();
    return toPublicUser(user, roleKeys);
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
    // 角色是整体替换语义(以提交内容为准),与资料补丁分开处理
    const roleKeys =
      patch.roles !== undefined
        ? await this.usersRepo.setRoles(id, patch.roles)
        : await this.usersRepo.roleKeysOf(id);
    return toPublicUser(user!, roleKeys);
  }

  // ---------- 角色管理(key/权限为代码事实源,仅显示名可改) ----------

  private async toRoleView(row: {
    key: string;
    name: string;
    userCount: number;
  }): Promise<RoleView> {
    return {
      key: row.key as RoleKey,
      name: row.name,
      userCount: row.userCount,
      rules: await this.casbin.rulesForRole(row.key),
    };
  }

  async listRoles(): Promise<RoleView[]> {
    const rows = await this.usersRepo.listRolesWithCounts();
    const views: RoleView[] = [];
    for (const row of rows) views.push(await this.toRoleView(row));
    return views;
  }

  async getRole(key: RoleKey): Promise<RoleView> {
    const row = await this.usersRepo.findRoleByKey(key);
    if (!row) throw new NotFoundException("角色不存在");
    return this.toRoleView({ ...row, userCount: await this.usersRepo.countUsersOfRole(key) });
  }

  async updateRoleName(key: RoleKey, input: RoleUpdateInput): Promise<RoleView> {
    const row = await this.usersRepo.updateRoleName(key, input.name);
    if (!row) throw new NotFoundException("角色不存在");
    return this.toRoleView({ ...row, userCount: await this.usersRepo.countUsersOfRole(key) });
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

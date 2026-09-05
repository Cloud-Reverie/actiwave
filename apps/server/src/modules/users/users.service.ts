import { Injectable, NotFoundException } from "@nestjs/common";
import { hash, verify } from "@node-rs/argon2";
import type { Gender, PublicUser, UpdateMeInput } from "@actiwave/api";
import type { AuthUser } from "../../common/decorators/current-user.decorator";
import type { UserRow } from "@actiwave/db";
import { CasbinService } from "../../common/casbin/casbin.service";
import { UsersRepository } from "./users.repository";

/** 对外暴露的用户视图 = @actiwave/api 契约定义 */
export type { PublicUser };

export interface CreateUserInput {
  username: string;
  password: string;
  nickname: string;
  avatarUrl: string | null;
  gender: Gender;
}

export function toPublicUser(user: UserRow, roleKeys: string[]): PublicUser {
  return {
    id: user.id,
    username: user.username,
    nickname: user.nickname,
    avatarUrl: user.avatarUrl,
    gender: user.gender,
    status: user.status,
    roles: roleKeys,
  };
}

@Injectable()
export class UsersService {
  constructor(
    private readonly repo: UsersRepository,
    private readonly casbin: CasbinService,
  ) {}

  async isUsernameTaken(username: string): Promise<boolean> {
    return (await this.repo.findByUsername(username)) !== undefined;
  }

  async createUser(input: CreateUserInput): Promise<PublicUser> {
    const { user, roleKeys } = await this.repo.createWithRoles(
      {
        username: input.username,
        passwordHash: await hash(input.password), // 默认 argon2id(OWASP 推荐参数)
        nickname: input.nickname,
        avatarUrl: input.avatarUrl,
        gender: input.gender,
      },
      ["user"],
    );
    return toPublicUser(user, roleKeys);
  }

  /** 登录用:校验用户名+密码;失败统一返回 null,不区分"用户不存在/密码错" */
  async verifyCredentials(
    username: string,
    password: string,
  ): Promise<UserRow | null> {
    const user = await this.repo.findByUsername(username);
    if (!user) return null;
    const ok = await verify(user.passwordHash, password);
    return ok ? user : null;
  }

  /** JWT Guard 回调:查用户 + 角色;不存在返回 null(不抛,由 Guard 决定 401) */
  async findAuthUserById(id: string): Promise<AuthUser | null> {
    const user = await this.repo.findById(id);
    if (!user) return null;
    const roleKeys = await this.repo.roleKeysOf(user.id);
    return {
      id: user.id,
      username: user.username,
      nickname: user.nickname,
      avatarUrl: user.avatarUrl,
      gender: user.gender,
      status: user.status,
      roles: roleKeys,
    };
  }

  async getMe(id: string): Promise<PublicUser> {
    const user = await this.repo.findById(id);
    if (!user) throw new NotFoundException("用户不存在");
    return toPublicUser(user, await this.repo.roleKeysOf(id));
  }

  /** 自助开通创作者:授予 creator 角色(幂等),返回更新后的用户 */
  async becomeCreator(id: string): Promise<PublicUser> {
    const user = await this.repo.findById(id);
    if (!user) throw new NotFoundException("用户不存在");
    const roleKeys = await this.repo.grantRole(id, "creator");
    await this.casbin.reload(); // 角色绑定变更 → 策略即时生效
    return toPublicUser(user, roleKeys);
  }

  async updateMe(id: string, patch: UpdateMeInput): Promise<PublicUser> {
    const updated = await this.repo.updateProfile(id, patch);
    if (!updated) throw new NotFoundException("用户不存在");
    return toPublicUser(updated, await this.repo.roleKeysOf(id));
  }

  /**
   * 自查:当前用户对给定路径+方法是否放行(ADR-012 页面访问策略化)。
   * 判定本体与 API 边界完全同源——同一个 enforcer、同一张策略表。
   */
  can(userId: string, path: string, method: string): Promise<boolean> {
    return this.casbin.enforce(userId, path, method);
  }
}

import { Injectable, NotFoundException } from "@nestjs/common";
import { hash, verify } from "@node-rs/argon2";
import type { AuthUser } from "../../common/decorators/current-user.decorator";
import type { UserRow } from "../../infra/db/schema";
import { UsersRepository } from "./users.repository";
import type { UpdateMeInput } from "./dto/update-me.dto";

/** 对外暴露的用户视图(永不含 passwordHash) */
export interface PublicUser {
  id: string;
  username: string;
  nickname: string;
  avatarUrl: string | null;
  gender: UserRow["gender"];
  status: UserRow["status"];
  roles: string[];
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

export interface CreateUserInput {
  username: string;
  password: string;
  nickname: string;
  avatarUrl: string | null;
  gender: UserRow["gender"];
}

@Injectable()
export class UsersService {
  constructor(private readonly repo: UsersRepository) {}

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

  async updateMe(id: string, patch: UpdateMeInput): Promise<PublicUser> {
    const updated = await this.repo.updateProfile(id, patch);
    if (!updated) throw new NotFoundException("用户不存在");
    return toPublicUser(updated, await this.repo.roleKeysOf(id));
  }
}

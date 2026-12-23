import { BadRequestException, ForbiddenException, HttpException, Injectable, NotFoundException } from "@nestjs/common";
import { hash, verify } from "@node-rs/argon2";
import type { CreatorJoin, Gender, PublicUser, UpdateMeInput } from "@actiwave/api";
import { env } from "../../config";
import { log } from "../../common/log";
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
    loginFailures: user.loginFailures,
    lockedUntil: user.lockedUntil,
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

  // ---------- 登录防爆破(ADR-041):账号锁定 ----------

  /** 连续失败锁定阈值与锁定期 */
  static readonly MAX_LOGIN_FAILURES = 5;
  static readonly LOCK_DURATION_MS = 15 * 60_000;

  /** 锁定检查:锁定中的账号无论密码对错都回 429(否则失败路径永远 401,提示误导) */
  assertLoginNotLocked(user: { status: string; lockedUntil: Date | null }): void {
    if (user.status !== "locked") return;
    const until = user.lockedUntil?.getTime() ?? 0;
    if (until > Date.now()) {
      const minutes = Math.max(1, Math.ceil((until - Date.now()) / 60_000));
      throw new HttpException(
        `账号因连续登录失败被锁定,请约 ${minutes} 分钟后再试,或联系管理员解锁`,
        429,
      );
    }
  }

  /** 登录失败计数:连续 ≥5 次置 locked(15 分钟);未知用户名/已锁窗口内不累加 */
  async registerLoginFailure(username: string): Promise<void> {
    const user = await this.repo.findByUsername(username);
    if (!user || user.status === "banned") return;
    this.assertLoginNotLocked(user); // 已锁窗口内直接 429,不再累加(防恶意续锁)
    const failures = user.loginFailures + 1;
    if (failures >= UsersService.MAX_LOGIN_FAILURES) {
      await this.repo.updateLockout(user.id, {
        loginFailures: failures,
        status: "locked",
        lockedUntil: new Date(Date.now() + UsersService.LOCK_DURATION_MS),
      });
      log.warn(`用户连续登录失败触发锁定`, { username, failures, lockMinutes: 15 });
    } else {
      await this.repo.updateLockout(user.id, { loginFailures: failures });
    }
  }

  /** 成功登录:清零计数;若处于已过期的锁定则顺带懒解锁回 active */
  async clearLoginFailures(user: UserRow): Promise<void> {
    if (user.loginFailures === 0 && user.status !== "locked") return;
    await this.repo.updateLockout(user.id, {
      loginFailures: 0,
      lockedUntil: null,
      status: user.status === "locked" ? "active" : user.status,
    });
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

  /**
   * 自助开通创作者:授予 creator 角色(幂等),返回更新后的用户。
   * 创作者可调用付费生成,门槛由 CREATOR_INVITE_CODES 控制(null=开放,[]=关闭,否则校验邀请码)。
   */
  /** 自助开通创作者现在怎么走(邀请码由环境变量配置,ADR-045) */
  creatorJoin(allowedCodes: readonly string[] | null = env.CREATOR_INVITE_CODES): CreatorJoin {
    return { mode: allowedCodes === null ? "open" : allowedCodes.length > 0 ? "code" : "closed" };
  }

  async becomeCreator(
    id: string,
    inviteCode?: string,
    allowedCodes: readonly string[] | null = env.CREATOR_INVITE_CODES,
  ): Promise<PublicUser> {
    const user = await this.repo.findById(id);
    if (!user) throw new NotFoundException("用户不存在");
    const roles = await this.repo.roleKeysOf(id);
    if (roles.includes("creator")) return toPublicUser(user, roles); // 幂等:已开通不再校验
    if (allowedCodes !== null) {
      if (allowedCodes.length === 0) {
        throw new ForbiddenException("现在还没有开放自助开通，请联系管理员");
      }
      if (!inviteCode || !allowedCodes.includes(inviteCode)) {
        log.warn(`开通创作者邀请码无效`, { userId: user.id, username: user.username });
        throw new ForbiddenException(inviteCode ? "这个邀请码用不了，检查一下有没有输错。" : "先填上邀请码，再开通。");
      }
    }
    const roleKeys = await this.repo.grantRole(id, "creator");
    await this.casbin.reload(); // 角色绑定变更 → 策略即时生效
    return toPublicUser(user, roleKeys);
  }

  async updateMe(id: string, patch: UpdateMeInput): Promise<PublicUser> {
    const updated = await this.repo.updateProfile(id, patch);
    if (!updated) throw new NotFoundException("用户不存在");
    return toPublicUser(updated, await this.repo.roleKeysOf(id));
  }

  /** 自助改密(ADR-041):旧密码错抛 400;成功后旧 token 不失效(取舍见 ADR-041) */
  async changePassword(
    id: string,
    oldPassword: string,
    newPassword: string,
  ): Promise<PublicUser> {
    const user = await this.repo.findById(id);
    if (!user) throw new NotFoundException("用户不存在");
    const ok = await verify(user.passwordHash, oldPassword);
    if (!ok) throw new BadRequestException("原密码不正确");
    const updated = await this.repo.adminUpdate(id, {
      passwordHash: await hash(newPassword),
    });
    if (!updated) throw new NotFoundException("用户不存在");
    log.warn(`用户自助修改了密码`, { userId: user.id, username: user.username });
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

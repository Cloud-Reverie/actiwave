import {
  ConflictException,
  Injectable,
  UnauthorizedException,
} from "@nestjs/common";
import { JwtService } from "@nestjs/jwt";
import type { LoginInput, PublicUser, RegisterInput } from "@actiwave/api";
// DI 注入:必须值导入(import type 会使构造参数元数据退化为 Function,见 docs/development/pitfalls.md P-05)
import { CasbinService } from "../../common/casbin/casbin.service";
import { UsersService } from "../users/users.service";

export interface AuthResult {
  user: PublicUser;
  accessToken: string;
  tokenType: "Bearer";
}

@Injectable()
export class AuthService {
  constructor(
    private readonly users: UsersService,
    private readonly jwt: JwtService,
    private readonly casbin: CasbinService,
  ) {}

  async register(input: RegisterInput): Promise<AuthResult> {
    if (await this.users.isUsernameTaken(input.username)) {
      throw new ConflictException("用户名已被占用");
    }

    const user = await this.users.createUser({
      username: input.username,
      password: input.password,
      nickname: input.nickname ?? input.username,
      avatarUrl: input.avatarUrl ?? null,
      gender: input.gender ?? "undisclosed",
    });
    await this.casbin.reload(); // 新用户角色绑定进入策略
    return this.issue(user);
  }

  async login(input: LoginInput): Promise<AuthResult> {
    const row = await this.users.verifyCredentials(
      input.username,
      input.password,
    );
    if (!row) {
      // ADR-041 防爆破:失败计数(内部含锁定检查——已锁窗口内直接 429,未知用户名空操作)
      await this.users.registerLoginFailure(input.username);
      throw new UnauthorizedException("用户名或密码错误");
    }
    if (row.status === "banned") {
      throw new UnauthorizedException("账号已被封禁");
    }
    // 锁定中 → 429;锁定期已过则不抛,走下方懒解锁
    this.users.assertLoginNotLocked(row);
    await this.users.clearLoginFailures(row);
    const user = await this.users.getMe(row.id);
    return this.issue(user);
  }

  private issue(user: PublicUser): AuthResult {
    // 只放 sub;角色每次请求由 Guard 查库,保证变更即时生效
    const accessToken = this.jwt.sign({ sub: user.id });
    return { user, accessToken, tokenType: "Bearer" };
  }
}

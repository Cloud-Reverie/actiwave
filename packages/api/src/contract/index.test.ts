import { describe, expect, it } from "vitest";
import {
  AuthResultSchema,
  LoginSchema,
  PublicUserSchema,
  RegisterSchema,
  UpdateMeSchema,
} from "./index";

const validUser = {
  id: "0192a0aa-1111-7abc-8def-001122334455",
  username: "alice",
  nickname: "Alice",
  avatarUrl: null,
  gender: "undisclosed",
  status: "active",
  loginFailures: 0,
  lockedUntil: null,
  roles: ["user"],
} as const;

describe("RegisterSchema", () => {
  const valid = { username: "alice", password: "password123" };

  it("最小合法输入通过", () => {
    expect(RegisterSchema.parse(valid)).toEqual(valid);
  });

  it("可选昵称传空串(表单未填)归一为 undefined,通过校验", () => {
    expect(RegisterSchema.parse({ ...valid, nickname: "" }).nickname).toBeUndefined();
  });

  it("中文用户名合法", () => {
    expect(RegisterSchema.parse({ ...valid, username: "凌波玩家" }).username).toBe("凌波玩家");
  });

  it("用户名含非法字符或过短 → 拒绝", () => {
    expect(RegisterSchema.safeParse({ ...valid, username: "a b!" }).success).toBe(false);
    expect(RegisterSchema.safeParse({ ...valid, username: "x" }).success).toBe(false);
  });

  it("密码不足 8 位 → 拒绝", () => {
    expect(RegisterSchema.safeParse({ ...valid, password: "1234567" }).success).toBe(false);
  });

  it("非法性别/头像 URL → 拒绝", () => {
    expect(RegisterSchema.safeParse({ ...valid, gender: "unknown" }).success).toBe(false);
    expect(RegisterSchema.safeParse({ ...valid, avatarUrl: "not-a-url" }).success).toBe(false);
  });
});

describe("LoginSchema", () => {
  it("非空即过,不做强度校验(防用户名枚举)", () => {
    expect(LoginSchema.parse({ username: "a", password: "1" })).toBeTruthy();
    expect(LoginSchema.safeParse({ username: "", password: "1" }).success).toBe(false);
  });
});

describe("UpdateMeSchema", () => {
  it("空对象 → 拒绝(至少一个字段)", () => {
    expect(UpdateMeSchema.safeParse({}).success).toBe(false);
  });

  it("单字段更新合法,avatarUrl 可显式置空", () => {
    expect(UpdateMeSchema.parse({ nickname: "新昵称" })).toEqual({ nickname: "新昵称" });
    expect(UpdateMeSchema.parse({ avatarUrl: null })).toEqual({ avatarUrl: null });
  });
});

describe("响应模型", () => {
  it("PublicUserSchema 接受合法用户", () => {
    expect(PublicUserSchema.parse(validUser).username).toBe("alice");
  });

  it("多余字段被剥离(契约收敛)", () => {
    const parsed = PublicUserSchema.parse({ ...validUser, passwordHash: "x" });
    expect(parsed).not.toHaveProperty("passwordHash");
  });

  it("对外用户视图是白名单:表里新加的列与邮箱不进视图(ADR-066)", () => {
    const parsed = PublicUserSchema.parse({ ...validUser, email: "a@example.com", internalNote: "仅服务端" });
    expect(Object.keys(parsed).sort()).toEqual(
      ["avatarUrl", "gender", "id", "lockedUntil", "loginFailures", "nickname", "roles", "status", "username"],
    );
  });

  it("AuthResultSchema 校验 token 结构", () => {
    const ok = AuthResultSchema.safeParse({
      user: validUser,
      accessToken: "t",
      tokenType: "Bearer",
    });
    expect(ok.success).toBe(true);

    const bad = AuthResultSchema.safeParse({
      user: validUser,
      accessToken: "t",
      tokenType: "Basic",
    });
    expect(bad.success).toBe(false);
  });
});

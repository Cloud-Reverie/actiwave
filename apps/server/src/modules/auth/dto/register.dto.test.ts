import { describe, expect, it } from "vitest";
import { RegisterSchema } from "./register.dto";
import { UpdateMeSchema } from "../../users/dto/update-me.dto";

describe("RegisterSchema", () => {
  const valid = {
    username: "alice",
    password: "password123",
  };

  it("最小合法输入通过,缺省字段由服务层兜底", () => {
    expect(RegisterSchema.parse(valid)).toEqual(valid);
  });

  it("中文用户名合法", () => {
    expect(RegisterSchema.parse({ ...valid, username: "千幕玩家" }).username).toBe("千幕玩家");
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

describe("UpdateMeSchema", () => {
  it("空对象 → 拒绝(至少一个字段)", () => {
    expect(UpdateMeSchema.safeParse({}).success).toBe(false);
  });

  it("单字段更新合法,avatarUrl 可显式置空", () => {
    expect(UpdateMeSchema.parse({ nickname: "新昵称" })).toEqual({ nickname: "新昵称" });
    expect(UpdateMeSchema.parse({ avatarUrl: null })).toEqual({ avatarUrl: null });
    expect(UpdateMeSchema.parse({ gender: "female" }).gender).toBe("female");
  });
});

import { describe, expect, it } from "vitest";
import { loginHref, safeNext } from "./login-redirect";

describe("login redirect", () => {
  it("只接受站内路径", () => {
    expect(safeNext("/create/projects/x/graph?storyline=a")).toBe("/create/projects/x/graph?storyline=a");
    expect(safeNext("//evil.com")).toBeNull();
    expect(safeNext("/\\evil.com")).toBeNull();
    expect(safeNext("https://evil.com")).toBeNull();
    expect(safeNext("/login?next=/x")).toBeNull();
    expect(safeNext(null)).toBeNull();
  });
  it("登录页地址带上回跳路径", () => {
    expect(loginHref("/create/projects")).toBe("/login?next=%2Fcreate%2Fprojects");
    expect(loginHref("/")).toBe("/login");
    expect(loginHref("//evil.com")).toBe("/login");
  });
});

import { afterEach, describe, expect, it, vi } from "vitest";
import { api, ApiError, configureApi, getApiConfig, cjkPunctuation } from "./client";

function mockFetchOnce(status: number, body: unknown): typeof fetch {
  return vi.fn().mockResolvedValue(
    new Response(body === undefined ? "" : JSON.stringify(body), {
      status,
      headers: { "content-type": "application/json" },
    }),
  ) as unknown as typeof fetch;
}

const ORIGINAL_FETCH = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = ORIGINAL_FETCH;
  configureApi({ baseUrl: "", getToken: undefined, onUnauthorized: undefined });
});

describe("configureApi", () => {
  it("baseUrl 默认同源,可覆盖", () => {
    expect(getApiConfig().baseUrl).toBe("");
    configureApi({ baseUrl: "http://localhost:3001" });
    expect(getApiConfig().baseUrl).toBe("http://localhost:3001");
  });
});

describe("api client", () => {
  it("登录成功:走 /api 前缀,携带 JSON body,响应经契约校验", async () => {
    const fetchMock = mockFetchOnce(200, {
      user: {
        id: "0192a0aa-1111-7abc-8def-001122334455",
        username: "alice",
        nickname: "Alice",
        avatarUrl: null,
        gender: "undisclosed",
        status: "active",
        loginFailures: 0,
        lockedUntil: null,
        roles: ["user"],
      },
      accessToken: "tok",
      tokenType: "Bearer",
    });
    globalThis.fetch = fetchMock;

    const result = await api.login({ username: "alice", password: "password123" });

    expect(result.accessToken).toBe("tok");
    const [url, init] = (fetchMock as unknown as ReturnType<typeof vi.fn>).mock.calls[0] as [
      string,
      RequestInit,
    ];
    expect(url).toBe("/api/auth/login");
    expect(init.method).toBe("POST");
    expect(JSON.parse(init.body as string)).toEqual({
      username: "alice",
      password: "password123",
    });
  });

  it("有 token 时注入 Bearer 头", async () => {
    const fetchMock = mockFetchOnce(200, { username: "alice", nickname: "a", avatarUrl: null, gender: "undisclosed", status: "active",
        loginFailures: 0,
        lockedUntil: null, roles: [], id: "0192a0aa-1111-7abc-8def-001122334455" });
    globalThis.fetch = fetchMock;
    configureApi({ getToken: () => "tok-1", baseUrl: "http://localhost:3001" });

    await api.me();

    const [url, init] = (fetchMock as unknown as ReturnType<typeof vi.fn>).mock.calls[0] as [string, RequestInit];
    expect(url).toBe("http://localhost:3001/api/users/me");
    expect((init.headers as Record<string, string>).authorization).toBe("Bearer tok-1");
  });

  it("400 响应:还原 message 与字段级 issues", async () => {
    globalThis.fetch = mockFetchOnce(400, {
      statusCode: 400,
      message: "参数校验失败",
      issues: [
        { path: "password", message: "密码至少 8 位" },
        { path: "username", message: "用户名须为 2-32 位字母、数字、下划线或中文" },
      ],
    });

    const err = await api
      .register({ username: "x", password: "1", nickname: undefined })
      .catch((e) => e);
    expect(err).toBeInstanceOf(ApiError);
    expect((err as ApiError).status).toBe(400);
    expect((err as ApiError).issues).toEqual([
      { path: "password", message: "密码至少 8 位" },
      { path: "username", message: "用户名须为 2-32 位字母、数字、下划线或中文" },
    ]);
  });

  it("message 为数组的错误(NestJS 默认风格)拼接为字符串", async () => {
    globalThis.fetch = mockFetchOnce(401, { statusCode: 401, message: ["用户名或密码错误"] });
    const err = await api.login({ username: "a", password: "b" }).catch((e) => e);
    expect((err as ApiError).message).toBe("用户名或密码错误");
  });

  it("英文原文、内部标识与网络异常换成中文说明,原文留在 detail", async () => {
    globalThis.fetch = mockFetchOnce(500, { statusCode: 500, message: "Internal server error" });
    const e500 = (await api.me().catch((e) => e)) as ApiError;
    expect(e500.message).toBe("服务器开小差了，请稍后重试");
    expect(e500.detail).toBe("Internal server error");

    globalThis.fetch = mockFetchOnce(404, { message: 'skill "wizard.polish" 未配置模型路由(admin /admin/llm)' });
    const eSkill = (await api.me().catch((e) => e)) as ApiError;
    expect(eSkill.message).toBe("这个 AI 功能还没有配置好，请联系管理员");

    globalThis.fetch = vi.fn().mockRejectedValueOnce(new TypeError("Failed to fetch"));
    const eNet = (await api.me().catch((e) => e)) as ApiError;
    expect(eNet.status).toBe(0);
    expect(eNet.message).toBe("网络连接失败，请检查网络后重试");
  });

  it("401 触发 onUnauthorized 回调", async () => {
    const onUnauthorized = vi.fn();
    configureApi({ onUnauthorized });
    globalThis.fetch = mockFetchOnce(401, { statusCode: 401, message: "令牌无效或已过期" });

    await api.me().catch(() => undefined);
    expect(onUnauthorized).toHaveBeenCalledTimes(1);
  });
});

describe("api client · 端点模板路径填充(防 {id} 字面量回归)", () => {
  const USER = {
    id: "0192a0aa-2222-7abc-8def-001122334455",
    username: "bob",
    nickname: "Bob",
    avatarUrl: null,
    gender: "undisclosed",
    status: "active",
        loginFailures: 0,
        lockedUntil: null,
    roles: ["user"],
  };

  it("adminUser:URL 含实际 id 而非 {id} 模板", async () => {
    const fetchMock = mockFetchOnce(200, USER);
    globalThis.fetch = fetchMock;
    await api.adminUser(USER.id);
    const url = (fetchMock as unknown as { mock: { calls: unknown[][] } }).mock.calls[0]![0];
    expect(String(url)).toContain(`/api/admin/users/${USER.id}`);
    expect(String(url)).not.toContain("%7B");
  });

  it("adminUpdateUser / adminDeleteUser:同样填充实际 id", async () => {
    const fetchMock = vi
      .fn()
      .mockImplementation(() =>
        Promise.resolve(new Response(JSON.stringify(USER), {
          status: 200,
          headers: { "content-type": "application/json" },
        })),
      ) as unknown as typeof fetch;
    globalThis.fetch = fetchMock;
    await api.adminUpdateUser(USER.id, { nickname: "x" });
    await api.adminDeleteUser(USER.id);
    const calls = (fetchMock as unknown as { mock: { calls: unknown[][] } }).mock.calls;
    expect(String(calls[0]![0])).toContain(USER.id);
    expect(String(calls[1]![0])).toContain(USER.id);
  });

  it("adminRole:角色 key 填充", async () => {
    const fetchMock = mockFetchOnce(200, {
      key: "admin",
      name: "管理员",
      isSystem: true,
      userCount: 1,
      inherits: ["creator"],
      rules: [],
    });
    globalThis.fetch = fetchMock;
    await api.adminRole("admin");
    const url = (fetchMock as unknown as { mock: { calls: unknown[][] } }).mock.calls[0]![0];
    expect(String(url)).toBe("/api/admin/roles/admin");
  });
});

describe("cjkPunctuation", () => {
  it("贴着汉字的半角标点换成全角,数字、英文与路径不动", () => {
    expect(cjkPunctuation("内容已被其他会话修改,本地草稿已保留,请比较后再应用")).toBe("内容已被其他会话修改，本地草稿已保留，请比较后再应用");
    expect(cjkPunctuation("剧情流「序章」是旧格式(先打开一次):再导出")).toBe("剧情流「序章」是旧格式（先打开一次）：再导出");
    expect(cjkPunctuation("限额 1,000 元 · see https://a.b/c (v2)")).toBe("限额 1,000 元 · see https://a.b/c (v2)");
  });
});

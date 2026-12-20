import { test, expect, type Page } from "@playwright/test";

/**
 * 平台层截图矩阵：样式重构（如颜色改 token、作品主题氛围档）前后逐页对比。
 * 只在设置 UI_VISUAL_DIR 时运行；基线写在该目录（仓库外），首次运行加 --update-snapshots 生成。
 * 依赖隔离库里 seed 的管理员与演示作品「雾都疑云」，需提供 UI_VISUAL_ADMIN_PASSWORD。
 */
const dir = process.env.UI_VISUAL_DIR;
const password = process.env.UI_VISUAL_ADMIN_PASSWORD;
test.skip(!dir || !password, "Set UI_VISUAL_DIR and UI_VISUAL_ADMIN_PASSWORD");

const widths = [
  { name: "desktop", width: 1440, height: 1000 },
  { name: "phone", width: 390, height: 844 },
] as const;

let token = "",
  owner = "",
  project = "",
  shot = "";

test.beforeAll(async ({ request }) => {
  const login = await request.post("/api/auth/login", {
    data: { username: "admin", password },
  });
  expect(login.ok()).toBeTruthy();
  ({ accessToken: token } = await login.json());
  const headers = { authorization: `Bearer ${token}` };
  owner = (await (await request.get("/api/users/me", { headers })).json()).id;
  const list = await (
    await request.get("/api/creator/projects", { headers })
  ).json();
  project = list.items.find((p: { title: string }) => p.title === "雾都疑云")
    .id;
  const graph = await (
    await request.get(`/api/creator/projects/${project}/graph`, { headers })
  ).json();
  shot = graph.shots[0].id;
});

test.beforeEach(async ({ page }) => {
  await page.addInitScript(
    (value) => localStorage.setItem("actiwave.token", value),
    token,
  );
  await page.route("**/api/**/generate*", (route) =>
    route.abort("blockedbyclient"),
  );
});

async function settle(page: Page, path: string) {
  await page.goto(path, { waitUntil: "networkidle" });
  await expect(page.locator(".loading")).toHaveCount(0);
  await page.evaluate(() => document.fonts.ready);
  await page.waitForTimeout(400);
  // 开发角标与监控实时数值每次都不同：隐藏但保留占位
  await page.addStyleTag({
    content: `nextjs-portal { display: none !important; }
      .monitor-meter-val, .monitor-latency, .monitor-proc, .monitor-seen { visibility: hidden !important; }
      .admin-bar-actions > span { display: none !important; }
      .monitor-bar-fill { visibility: hidden !important; }`,
  });
  // SMIL 流光光珠不受 animations: "disabled" 控制：停在起点再比较
  await page.evaluate(() =>
    document.querySelectorAll("svg").forEach((svg) => {
      svg.pauseAnimations();
      svg.setCurrentTime(0);
    }),
  );
}

const routes = (): [string, string][] => [
  ["home", "/"],
  ["login", "/login"],
  ["register", "/register"],
  ["account", "/account"],
  ["creator-profile", `/creator/${owner}`],
  ["create", "/create"],
  ["create-projects", "/create/projects"],
  ["create-assets", "/create/assets"],
  ["create-new", "/create/new"],
  ["create-tasks", "/create/tasks"],
  ["create-quota", "/create/quota"],
  ["create-own-models", "/create/own-models"],
  ["project", `/create/projects/${project}`],
  ["overview", `/create/projects/${project}/overview`],
  ["codex", `/create/projects/${project}/codex`],
  ["graph", `/create/projects/${project}/graph`],
  ["shot", `/create/projects/${project}/graph/shot/${shot}`],
  ["publish", `/create/projects/${project}/publish`],
  ["admin-users", "/admin/users"],
  ["admin-user", `/admin/users/${owner}`],
  ["admin-user-new", "/admin/users/new"],
  ["admin-roles", "/admin/roles"],
  ["admin-role", "/admin/roles/creator"],
  ["admin-role-rules", "/admin/roles/creator/rules"],
  ["admin-role-new", "/admin/roles/new"],
  ["admin-llm-channels", "/admin/llm/channels"],
  ["admin-llm-models", "/admin/llm/models"],
  ["admin-llm-skill", "/admin/llm/skills/shot.beat.videoprompt"],
  ["admin-llm-skills", "/admin/llm/skills"],
  ["admin-llm-usage", "/admin/llm/usage"],
  ["admin-llm-usage-ledger", "/admin/llm/usage/ledger"],
  ["admin-llm-usage-bills", "/admin/llm/usage/bills"],
  ["admin-llm-plans", "/admin/llm/plans"],
  ["admin-llm-pools", "/admin/llm/plans/pools"],
  ["admin-monitor", "/admin/monitor"],
  ["admin-reports", "/admin/reports"],
];

for (const vp of widths) {
  test(`platform pages unchanged at ${vp.name}`, async ({ page }) => {
    test.setTimeout(600_000);
    await page.setViewportSize({ width: vp.width, height: vp.height });
    const failures: string[] = [];
    for (const [name, path] of routes()) {
      await settle(page, path);
      try {
        await expect(page).toHaveScreenshot(`${vp.name}-${name}.png`, {
          fullPage: true,
          animations: "disabled",
          caret: "hide",
          // 原生下拉箭头偶有 1–2 像素抖动
          maxDiffPixels: 40,
          // 逐像素色差阈值（0–1）；审计细微色差时可调低，如 0.03
          threshold: Number(process.env.UI_VISUAL_THRESHOLD ?? 0.2),
        });
      } catch (e) {
        failures.push(`${name}: ${(e as Error).message.split("\n")[0]}`);
      }
    }
    expect(failures).toEqual([]);
  });
}

import { test, expect } from "@playwright/test";
test("all admin subpages render at desktop and phone widths", async ({
  page,
  request,
}) => {
  test.setTimeout(180_000);
  const token = process.env.UI_TEST_ADMIN_TOKEN;
  test.skip(
    !token,
    "Supply the temporary isolated-database administrator token for admin acceptance",
  );
  const me = await (
    await request.get("/api/users/me", {
      headers: { authorization: `Bearer ${token}` },
    })
  ).json();
  await page.addInitScript(
    (value) => localStorage.setItem("actiwave.token", value),
    token!,
  );
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const routes = [
    "/admin",
    "/admin/users",
    "/admin/users/new",
    `/admin/users/${me.id}`,
    "/admin/roles",
    "/admin/roles/new",
    "/admin/roles/creator",
    "/admin/roles/creator/rules",
    "/admin/ops",
    "/admin/llm",
    "/admin/llm/assistant/questions",
    "/admin/llm/channels",
    "/admin/llm/models",
    "/admin/llm/skills/shot.beat.videoprompt",
    "/admin/llm/skills",
    "/admin/llm/usage",
    "/admin/llm/usage/report",
    "/admin/llm/usage/ledger",
    "/admin/llm/usage/pending",
    "/admin/llm/usage/bills",
    "/admin/llm/usage/fuse",
    "/admin/llm/assistant",
    "/admin/llm/assistant/runs",
    "/admin/llm/plans",
    "/admin/llm/plans/pools",
    "/admin/llm/plans/gifts",
    "/admin/llm/plans/new-user",
    "/admin/monitor",
  ];
  for (const width of [320, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    for (const path of routes) {
      const response = await page.goto(path, { waitUntil: "networkidle" });
      expect(response?.status()).toBeLessThan(400);
      if (path === "/admin") await page.waitForURL("**/admin/users");
      if (path === "/admin/llm") await page.waitForURL("**/admin/llm/models");
      await expect(page.locator("h1")).toBeVisible();
      expect(
        await page.evaluate(() => document.body.scrollWidth),
      ).toBeLessThanOrEqual(width);
      // 后台只在桌面档显示固定页脚,手机等小屏档不显示(ADR-052)
      if (width < 1024) {
        await expect(page.locator(".site-footer")).toBeHidden();
      } else {
        const footer = await page.locator(".site-footer").boundingBox();
        expect(footer!.y + footer!.height).toBe(900);
      }
    }
  }
  expect(errors).toEqual([]);
});

import { test, expect } from "@playwright/test";

/**
 * 小秘书区(头像菜单进入,独立侧栏 7 页):桌面和手机宽度都能打开、不横向溢出;
 * 小秘书没开放时头像菜单里没有入口,区内显示原因。
 */
test("assistant area pages render at desktop and phone widths", async ({
  page,
  request,
}) => {
  test.setTimeout(180_000);
  const token = process.env.UI_TEST_ADMIN_TOKEN;
  test.skip(
    !token,
    "Supply the temporary isolated-database administrator token for assistant area acceptance",
  );
  const status = await (
    await request.get("/api/creator/assistant/status", {
      headers: { authorization: `Bearer ${token}` },
    })
  ).json();
  await page.addInitScript(
    (value) => localStorage.setItem("actiwave.token", value),
    token!,
  );
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));

  if (!status.enabled) {
    await page.goto("/assistant", { waitUntil: "networkidle" });
    await expect(page.locator(".ah-gate")).toBeVisible();
    await page.locator(".user-trigger").click();
    await expect(page.locator("a.dropdown-assistant")).toHaveCount(0);
    expect(errors).toEqual([]);
    return;
  }

  const routes = [
    "/assistant",
    "/assistant/threads",
    "/assistant/changes",
    "/assistant/memos",
    "/assistant/persona",
    "/assistant/usage",
    "/assistant/settings",
  ];
  for (const width of [320, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    for (const path of routes) {
      const response = await page.goto(path, { waitUntil: "networkidle" });
      expect(response?.status()).toBeLessThan(400);
      await expect(page.locator(".ah-page h1")).toBeVisible();
      expect(
        await page.evaluate(() => document.body.scrollWidth),
      ).toBeLessThanOrEqual(width);
    }
  }

  // 头像菜单里有「小秘书」,点进区内概览
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/create", { waitUntil: "networkidle" });
  await page.locator(".user-trigger").click();
  await page.locator("a.dropdown-assistant").click();
  await page.waitForURL("**/assistant");
  await expect(page.locator(".ah-page h1")).toHaveText("概览");
  expect(errors).toEqual([]);
});

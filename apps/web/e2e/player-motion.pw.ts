import { test, expect, type Page } from "@playwright/test";

/**
 * 选择时画面「呼吸」（播放器皮肤执行计划 A9）：在播放器试衣间里检查
 * - 4 倍 CPU 降速下，唐·宫阙选择卡等待期间（推近 + 灯火粒子）帧率不低于 30；
 * - 系统要求减少动效时，没有粒子、画面不推近。
 * 只在设置 PLAYER_LAB_URL 时运行（`pnpm --filter @actiwave/runtime-react lab`），不连 server。
 */
const lab = process.env.PLAYER_LAB_URL;
test.skip(!lab, "Set PLAYER_LAB_URL");

async function toChoices(page: Page) {
  await page.setViewportSize({ width: 1280, height: 720 });
  await page.goto(`${lab}/?theme=tang&lang=zh`);
  await page.getByRole("button", { name: "开始游戏", exact: true }).click();
  for (let i = 0; i < 4 && !(await page.getByRole("button", { name: "随她上楼" }).isVisible()); i++) {
    await page.mouse.click(640, 180);
    await page.waitForTimeout(300);
  }
  await expect(page.getByRole("button", { name: "随她上楼" })).toBeVisible();
}

test("4× CPU 降速下选择等待画面不掉到 30 帧以下", async ({ page }) => {
  await toChoices(page);
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("Emulation.setCPUThrottlingRate", { rate: 4 });
  await page.waitForTimeout(500);
  const fps = await page.evaluate(
    () =>
      new Promise<number>((resolve) => {
        let frames = 0;
        const start = performance.now();
        const tick = (now: number) => {
          frames++;
          if (now - start < 3000) requestAnimationFrame(tick);
          else resolve((frames * 1000) / (now - start));
        };
        requestAnimationFrame(tick);
      }),
  );
  await cdp.send("Emulation.setCPUThrottlingRate", { rate: 1 });
  console.log(`choices breathing fps @4x CPU: ${fps.toFixed(1)}`);
  expect(fps).toBeGreaterThanOrEqual(30);
});

test("减少动效：只保留静帧", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await toChoices(page);
  await page.waitForTimeout(1000);
  const scene = await page.evaluate(() => {
    const animated = document.getAnimations().map((a) => (a.effect as KeyframeEffect | null)?.target as Element | null);
    return { animations: animated.length, particles: document.querySelectorAll('[aria-hidden="true"] > svg[viewBox="-8 -8 16 16"]').length };
  });
  expect(scene).toEqual({ animations: 0, particles: 0 });
});

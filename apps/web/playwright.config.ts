import { defineConfig } from "@playwright/test";
const baseURL = process.env.UI_TEST_BASE_URL ?? "http://127.0.0.1:3002";
if (
  !["localhost", "127.0.0.1", "[::1]"].includes(new URL(baseURL).hostname) ||
  process.env.UI_TEST_ISOLATED !== "1"
)
  throw new Error(
    "UI acceptance requires a local isolated test server and UI_TEST_ISOLATED=1",
  );
export default defineConfig({
  testDir: "./e2e",
  testMatch: "**/*.pw.ts",
  workers: 1,
  timeout: 60_000,
  outputDir: process.env.UI_TEST_OUTPUT ?? "../../../tmp/ui-browser-results",
  reporter: [["list"]],
  // 截图矩阵（e2e/visual-matrix.pw.ts）的基线放在仓库外
  ...(process.env.UI_VISUAL_DIR
    ? { snapshotPathTemplate: `${process.env.UI_VISUAL_DIR}/{arg}{ext}` }
    : {}),
  use: {
    baseURL,
    navigationTimeout: 25_000,
    actionTimeout: 10_000,
    viewport: { width: 1440, height: 1000 },
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
    video: "off",
    launchOptions: {
      ...(process.env.UI_TEST_BROWSER
        ? { executablePath: process.env.UI_TEST_BROWSER }
        : {}),
    },
  },
});

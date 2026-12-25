import {
  test,
  expect,
  type Page,
  type APIRequestContext,
  type CDPSession,
} from "@playwright/test";
import { randomUUID } from "node:crypto";

// All mutations target a newly registered fixture owner. No live models are invoked.
const prefix = `ui_${Date.now().toString(36)}`;
let token: string, owner: string, project: string, shot: string, entity: string;
const created: string[] = [];
let request: APIRequestContext;
async function api(method: string, path: string, data?: unknown) {
  const response = await request.fetch(`/api${path}`, {
    method,
    data,
    headers: token ? { authorization: `Bearer ${token}` } : {},
  });
  expect(
    response.ok(),
    `${method} ${path}: ${await response.text()}`,
  ).toBeTruthy();
  return response.json();
}
async function goto(page: Page, path: string) {
  const response = await page.goto(path, { waitUntil: "networkidle" });
  expect(response?.status()).toBeLessThan(400);
  await expect(page.locator(".loading")).toHaveCount(0);
}
test.beforeAll(async ({ playwright, baseURL }) => {
  request = await playwright.request.newContext({ baseURL });
  const auth = await api("POST", "/auth/register", {
    username: prefix,
    password: "Ui-test-password-2026!",
  });
  token = auth.accessToken;
  owner = auth.user.id;
  await api("POST", "/users/me/become-creator");
  for (let i = 0; i < 22; i++) {
    const p = await api("POST", "/creator/projects", {
      title: `验收作品 ${i}`,
      synopsis: "这是跨页面验收数据。长标题与摘要用于验证卡片省略和换行。",
    });
    created.push(p.id);
  }
  project = created.at(-1)!;
  const base = `/creator/projects/${project}`;
  entity = (
    await api("POST", `${base}/codex`, {
      type: "character",
      name: "林舟",
      profile: "在风雨中寻找灯塔。",
    })
  ).slug;
  shot = (await api("POST", `${base}/shots`, { title: "灯塔" })).id;
  // 写分镜只走操作接口(ADR-080):加上测试用的拍,换掉建分镜时补的占位拍
  const fresh = await api("GET", `${base}/shots/${shot}`);
  const seeded = await api("POST", `${base}/shots/${shot}/ops`, {
    batchId: randomUUID(),
    ops: [
      {
        op: "insert",
        list: { kind: "beats" },
        item: { id: "beat_test", durationMs: 2000, description: "@林舟 看见灯塔。" },
        after: null,
      },
      ...fresh.shot.beats.map((b: { id: string }) => ({
        op: "delete",
        list: { kind: "beats" },
        id: b.id,
        old: b,
        after: "beat_test",
      })),
    ],
  });
  expect(seeded.outcomes.every((o: { status: string }) => o.status === "applied")).toBeTruthy();
  await api("PUT", `${base}/graph`, {
    baseVersion: 0,
    graph: {
      nodes: [
        { id: "start", kind: "start" },
        { id: "ending", kind: "ending", shot },
      ],
      edges: [{ from: "start", to: "ending" }],
    },
  });
  await api("PATCH", base, {
    baseRevision: 1,
    visibility: "public",
    allowRemix: true,
  });
  await api("POST", `${base}/publish`, { idempotencyKey: randomUUID() });
});
test.afterAll(async () => {
  if (request) {
    for (const id of created)
      await request.delete(`/api/creator/projects/${id}`, {
        headers: { authorization: `Bearer ${token}` },
      });
    await request.dispose();
  }
});
test.beforeEach(async ({ page }) => {
  await page.addInitScript(
    (value) => localStorage.setItem("actiwave.token", value),
    token,
  );
  // Any unexpected paid operation fails locally; individual mock tests override these exact routes.
  await page.route("**/api/**/generate*", (route) =>
    route.abort("blockedbyclient"),
  );
  await page.route("**/api/**/polish", (route) =>
    route.abort("blockedbyclient"),
  );
});

test("shared collection: real filter, mode/size persistence, independent scroll and accurate paging", async ({
  page,
}) => {
  await goto(page, "/create/projects");
  await expect(page.locator(".content-card")).toHaveCount(20);
  const footer = await page.locator(".site-footer").boundingBox(),
    pager = await page.locator(".list-pager").boundingBox();
  await page
    .locator(".list-scroll")
    .evaluate((el) => el.scrollTo(0, el.scrollHeight));
  expect(await page.locator(".site-footer").boundingBox()).toEqual(footer);
  expect(await page.locator(".list-pager").boundingBox()).toEqual(pager);
  await page.getByRole("button", { name: "下一页", exact: true }).click();
  await expect(page.locator(".content-card")).toHaveCount(2);
  await page
    .getByRole("textbox", { name: "搜索我的作品", exact: true })
    .fill("验收作品 21");
  await page
    .locator(".projects-filters")
    .getByRole("button", { name: "搜索", exact: true })
    .click();
  await expect(page.locator(".content-card")).toHaveCount(1);
  // 不管每页几条都只有一页时不显示分页条(UI 巡检 2026-12)
  await expect(page.locator(".list-pager")).toHaveCount(0);
  await page.getByRole("radio", { name: "列表", exact: true }).click();
  await expect(page.locator(".admin-table tbody tr")).toHaveCount(1);
  await page.getByRole("radio", { name: "卡片", exact: true }).click();
  for (const [label, width] of [
    ["大", 360],
    ["中", 300],
    ["小", 240],
  ] as const) {
    await page.getByRole("radio", { name: label, exact: true }).click();
    const box = await page.locator(".content-card").boundingBox();
    expect(box?.width).toBe(width);
    expect(box!.width / box!.height).toBeCloseTo(0.8, 2);
  }
  await goto(page, "/create/assets");
  await expect(
    page.locator('.card-size-switch [aria-checked="true"]'),
  ).toContainText("小");
  await expect(page.locator(".content-card")).toHaveCount(20);
  await page.getByRole("button", { name: "下一页", exact: true }).click();
  await expect(page.locator(".content-card")).toHaveCount(2);
});

test("cast page: edits save themselves, a two-session conflict asks which one to keep", async ({
  page,
}) => {
  const saved = async () =>
    (await api("GET", `/creator/projects/${project}/codex`)).entities.find((x: any) => x.slug === entity);
  await goto(page, `/create/projects/${project}/codex`);
  const card = page.locator(".cast-card");
  const name = card.getByRole("textbox", { name: "人物的名字" });
  await name.fill("林舟·草稿");
  await expect(card.locator(".cast-save")).toHaveText("已保存");
  expect((await saved()).name).toBe("林舟·草稿");
  await expect(page.locator('.cast-roster [aria-current="true"]')).toContainText("林舟·草稿");
  // 空名字不存,离开输入框退回原来的
  await name.fill("");
  await expect(card).toContainText("名字不能空着");
  await name.press("Tab");
  await expect(name).toHaveValue("林舟·草稿");
  // 别处改了同一项:两个都留着让人选;别的项照常存
  await api("PATCH", `/creator/projects/${project}/codex/${entity}`, {
    baseRevision: (await saved()).revision,
    name: "另一会话已保存",
  });
  await name.fill("本地改的名字");
  await card.getByRole("textbox", { name: "身份" }).fill("守灯人");
  const clash = card.getByRole("alert").filter({ hasText: "在别处也改了" });
  await expect(clash).toContainText("本地改的名字");
  await expect(clash).toContainText("另一会话已保存");
  await clash.getByRole("button", { name: "用这个" }).first().click();
  await expect(card.locator(".cast-save")).toHaveText("已保存");
  expect(await saved()).toMatchObject({ name: "本地改的名字", text: { identity: "守灯人" } });
});

test("cast page: the image opens in the shared modal, arrows step through the angles, Back closes it", async ({
  page,
}) => {
  await goto(page, `/create/projects/${project}/codex`);
  await page.locator(".cast-hero").getByRole("button", { name: "改提示词" }).click();
  const modal = page.getByRole("dialog");
  await expect(modal).toContainText("定妆照");
  await expect(modal).toContainText("1 / 6");
  await expect(modal.getByRole("textbox", { name: "画面提示词" })).not.toHaveValue("");
  await modal.focus();
  await page.keyboard.press("ArrowRight");
  await expect(modal).toContainText("2 / 6");
  // 没定长相前,其他角度不能出
  await expect(modal.getByRole("button", { name: /^生成一轮/ })).toBeDisabled();
  await page.goBack();
  await expect(modal).toHaveCount(0);
  await expect(page).toHaveURL(new RegExp(`/projects/${project}/codex`));
});

test("shot canvas: edit a beat in the modal, autosave, undo and redo", async ({
  page,
}) => {
  const description = async () =>
    (await api("GET", `/creator/projects/${project}/shots/${shot}`)).shot.beats[0]
      .description as string;
  const before = await description();
  // ?edit= 打开这一拍的编辑弹层(方案「分镜画布新布局」)
  await goto(page, `/create/projects/${project}/graph/shot/${shot}?edit=beat:beat_test`);
  const modal = page.locator('[role="dialog"][aria-modal="false"]');
  await expect(modal).toBeVisible();
  const box = modal.getByPlaceholder("这一拍发生了什么；输入 @ 引用人物、场景、物品");
  await box.fill("灯塔重新亮了起来。");
  // 停手约 1 秒自动保存,没有保存按钮
  await expect.poll(description, { timeout: 10_000 }).toBe("灯塔重新亮了起来。");
  // ⌘Z / Ctrl+Z 撤销的是这一页的操作,撤销也会自动保存
  await page.keyboard.press("ControlOrMeta+z");
  await expect.poll(description, { timeout: 10_000 }).toBe(before);
  await page.keyboard.press("ControlOrMeta+Shift+z");
  await expect.poll(description, { timeout: 10_000 }).toBe("灯塔重新亮了起来。");
  await modal.getByRole("button", { name: "关闭（Esc）", exact: true }).click();
  await expect(modal).toHaveCount(0);
  // 航标岛的后退键回剧情:改动已经存好,不再问要不要放弃
  await page.getByRole("button", { name: /^返回剧情/ }).click();
  await expect(page).toHaveURL(new RegExp(`/create/projects/${project}/graph(\\?|$)`));
});

test("shot canvas survives a full load where the shot arrives before the project (P-118)", async ({
  page,
}) => {
  const crashes: string[] = [];
  page.on("pageerror", (error) => crashes.push(error.message));
  page.on("console", (message) => {
    if (/Maximum update depth/.test(message.text())) crashes.push(message.text());
  });
  // Hold the project detail until the shot is on screen, like a slow response on a cold load.
  let release!: () => void;
  const held = new Promise<void>((resolve) => (release = resolve));
  await page.route(
    (url) => url.pathname === `/api/creator/projects/${project}`,
    async (route) => {
      await held;
      await route.continue();
    },
  );
  const shotLoaded = page.waitForResponse(
    (r) => r.url().endsWith(`/api/creator/projects/${project}/shots/${shot}`) && r.ok(),
  );
  await page.goto(`/create/projects/${project}/graph/shot/${shot}`, { waitUntil: "commit" });
  await shotLoaded;
  await page.waitForTimeout(1_500);
  expect(crashes).toEqual([]);
  release();
  await page.waitForResponse((r) => r.url().endsWith(`/api/creator/projects/${project}`));
  await expect(page.locator('.react-flow__node[data-id="beat:beat_test"]')).toBeVisible();
  expect(crashes).toEqual([]);
});

test("mobile drawer and portal: trapped focus, background inert, select keyboard and close restore", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await goto(page, "/create/projects");
  await page.locator(".mobile-menu-toggle").click();
  await expect(page.getByRole("dialog", { name: "创作中心" })).toBeVisible();
  for (let i = 0; i < 12; i++) {
    await page.keyboard.press("Tab");
    expect(
      await page.evaluate(
        () => !!document.activeElement?.closest(".admin-sidebar"),
      ),
    ).toBe(true);
  }
  await page.keyboard.press("Escape");
  await expect(page.locator(".mobile-menu-toggle")).toBeFocused();
  // 手机竖屏次要筛选收在「筛选」按钮里(ADR-052)
  await page.getByRole("button", { name: /^筛选/ }).click();
  const select = page.getByRole("combobox", { name: "作品状态" });
  await select.focus();
  await page.keyboard.press("Enter");
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("Enter");
  await expect(select).toContainText("草稿");
  expect(
    await page.evaluate(() => document.body.scrollWidth <= innerWidth),
  ).toBe(true);
});

test("leaving the cast page saves what was just typed, and the header menu closes on Escape", async ({
  page,
}) => {
  await goto(page, `/create/projects/${project}/overview`);
  await page
    .locator(".admin-sidebar")
    .getByRole("link", { name: /^人物与场景/ })
    .click();
  await page.locator(".cast-card").getByRole("textbox", { name: "性格" }).fill("还没停手就离开了");
  await page.goBack();
  await expect(page).toHaveURL(/overview/);
  await expect
    .poll(async () => (await api("GET", `/creator/projects/${project}/codex`)).entities.find((x: any) => x.slug === entity).text?.personality)
    .toBe("还没停手就离开了");
  await page.locator(".user-trigger").click();
  await expect(page.locator(".user-dropdown")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.locator(".user-dropdown")).toBeHidden();
});

test("asset folder create/upload/delete is real and reference protection remains visible", async ({
  page,
}) => {
  await goto(page, "/create/assets");
  await page
    .locator(".content-card")
    .filter({ hasText: "验收作品 21" })
    .click();
  await page.getByRole("button", { name: "新建目录", exact: true }).click();
  await page.getByRole("dialog").locator("input").fill("参考图片");
  await page.getByRole("button", { name: "创建", exact: true }).click();
  await expect(
    page.locator(".asset-folder-entry").filter({ hasText: "参考图片" }),
  ).toBeVisible();
  await page.locator("input[type=file]").setInputFiles({
    name: "reference.png",
    mimeType: "image/png",
    buffer: Buffer.from(
      "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
      "base64",
    ),
  });
  await expect(page.locator(".asset-content-card")).toHaveCount(1);
  const files = (
    await api("GET", `/creator/projects/${project}/assets/library`)
  ).files;
  const latest = (
    await api("GET", `/creator/projects/${project}/codex`)
  ).entities.find((x: any) => x.slug === entity);
  await api("PUT", `/creator/projects/${project}/codex/${entity}/slots`, {
    baseRevision: latest.revision,
    slot: "portrait",
    assetId: files[0].assetId,
  });
  await page
    .locator(".asset-content-card")
    .getByRole("button", { name: "删除", exact: true })
    .click();
  await page
    .getByRole("dialog")
    .getByRole("button", { name: "删除", exact: true })
    .click();
  await expect(page.getByRole("dialog").locator(".form-error")).toContainText(
    /引用|使用/,
  );
});

test("public SSR, error separation, draft and published playback remain independent", async ({
  page,
  baseURL,
}) => {
  const html = await (
    await request.get(`/?q=${encodeURIComponent("验收作品 21")}`)
  ).text();
  expect(html).toContain("验收作品 21");
  await goto(page, `/works/${project}/play`);
  await expect(page.locator(".site-footer")).toHaveCount(0);
  await expect(page.locator(".player-surface")).toBeVisible();
  await goto(page, `/create/projects/${project}/play`);
  await expect(page.locator(".site-footer")).toHaveCount(0);
  await page.route("**/api/creator/projects?*", (route) =>
    route.fulfill({
      status: 503,
      contentType: "application/json",
      body: JSON.stringify({ message: "测试服务不可用" }),
    }),
  );
  await goto(page, "/create/projects");
  await expect(page.locator(".form-error")).toContainText("加载失败");
  await expect(page.locator(".list-state")).not.toContainText("还没有作品");
});

test("anonymous and ordinary accounts retain route permissions", async ({
  browser,
  baseURL,
}) => {
  const plain = await api("POST", "/auth/register", {
    username: `plain_${randomUUID().slice(0, 8)}`,
    password: "Ui-test-password-2026!",
  });
  const context = await browser.newContext({
    viewport: { width: 320, height: 780 },
  });
  await context.addInitScript(
    (value) => localStorage.setItem("actiwave.token", value),
    plain.accessToken,
  );
  const page = await context.newPage();
  for (const path of ["/admin/users", "/create/projects"]) {
    await page.goto(baseURL + path, { waitUntil: "networkidle" });
    await expect(page.locator(".site-content")).toContainText(
      /访问权限|开通后/,
    );
    await expect(page.locator(".content-card,.admin-table")).toHaveCount(0);
    expect(
      await page.evaluate(() => document.body.scrollWidth),
    ).toBeLessThanOrEqual(320);
  }
  await context.close();
  const anon = await browser.newContext();
  const p = await anon.newPage();
  await p.goto(baseURL + "/admin/users");
  // 跳登录页时带上回跳地址,登录后回到原页面
  await p.waitForURL(/\/login\?next=%2Fadmin%2Fusers$/);
  await anon.close();
});

test("generation failure keeps manual inputs and never retries automatically", async ({
  page,
}) => {
  let calls = 0;
  await page.route("**/api/creator/projects/wizard/polish", (route) => {
    calls++;
    return route.fulfill({
      status: 503,
      json: { message: "模型尚未配置计价" },
    });
  });
  await goto(page, "/create/new");
  const input = page.locator("textarea").first();
  const original = "一位守塔人在风雨中寻找失踪的朋友。";
  await input.fill(original);
  await page.getByRole("button", { name: /AI 润色/ }).click();
  await expect(page.locator(".wz-error")).toContainText("计价");
  await expect(input).toHaveValue(original);
  await page.waitForTimeout(800);
  expect(calls).toBe(1);
});

test("wizard preserves manual text, previews polish and creates only after confirmation", async ({
  page,
}) => {
  let polishCalls = 0;
  await page.route("**/api/creator/projects/wizard/polish", (route) => {
    polishCalls++;
    return route.fulfill({
      json: {
        narrativeRoot: "润色后：一位守塔人在风雨中寻找失踪的朋友。",
        stylePrompt: "水彩",
        titleSuggestions: ["灯塔回声"],
      },
    });
  });
  await goto(page, "/create/new");
  const text = page.locator("textarea").first();
  await text.fill("一位守塔人在风雨中寻找失踪的朋友。");
  await page.getByRole("button", { name: /AI 润色/ }).click();
  await expect(page.getByRole("dialog")).toBeVisible();
  await expect(text).toHaveValue("一位守塔人在风雨中寻找失踪的朋友。");
  await page
    .getByRole("dialog")
    .getByRole("button", { name: /采用|采纳/ })
    .click();
  await expect(text).toHaveValue(/润色后/);
  await page.getByRole("button", { name: "下一步", exact: true }).click();
  await expect(page.locator(".wz-style-card")).toHaveCount(14);
  await page.getByRole("button", { name: /下一步/ }).click();
  await page
    .locator(".wizard-page input[maxlength='100']")
    .fill("浏览器空白作品");
  const createdResponse = page.waitForResponse(
    (r) =>
      r.url().endsWith("/api/creator/projects") &&
      r.request().method() === "POST",
  );
  await page.getByRole("button", { name: /空白/ }).click();
  const newProject = await (await createdResponse).json();
  created.push(newProject.id);
  await page.waitForURL(`**/create/projects/${newProject.id}/overview`);
  expect(polishCalls).toBe(1);
});

test("wizard streamed template is previewed before real creation; generation is mocked", async ({
  page,
}) => {
  const template = {
    design: {
      premise: "守塔人与朋友在海边重逢。",
      stylePrompt: "水彩",
      synopsis: "风雨之后的重逢。",
      entities: [
        { type: "character", name: "守塔人" },
        { type: "character", name: "朋友" },
        { type: "scene", name: "灯塔" },
        { type: "item", name: "旧信" },
      ].map((e) => ({ ...e, profile: "用于验收的设定", visualPrompt: "水彩" })),
      variable: { key: "trust", name: "信任", initial: 0, min: -10, max: 10 },
    },
    story: {
      shots: Array.from({ length: 5 }, (_, i) => ({
        title: `第${i + 1}幕`,
        beats: [{ description: "灯光照亮海面。", dialogue: [] }],
      })),
      choice: {
        atShotIndex: 2,
        narration: "是否相信朋友？",
        options: [
          { label: "相信", effect: 1 },
          { label: "怀疑", effect: -1 },
        ],
      },
      endings: [
        {
          tone: "good",
          title: "重逢",
          beats: [{ description: "两人在灯塔下相见。", dialogue: [] }],
        },
        {
          tone: "bad",
          title: "远行",
          beats: [{ description: "船消失在海面。", dialogue: [] }],
        },
      ],
    },
  };
  let generated = 0;
  await page.route("**/api/creator/projects/wizard/generate", (route) => {
    generated++;
    return route.fulfill({
      contentType: "text/event-stream",
      body: `event: stage\ndata: ${JSON.stringify({ type: "stage", stage: "design" })}\n\nevent: done\ndata: ${JSON.stringify({ type: "done", result: template })}\n\n`,
    });
  });
  await goto(page, "/create/new");
  await page
    .locator("textarea")
    .first()
    .fill("一位守塔人在风雨中寻找失踪的朋友。");
  await page.getByRole("button", { name: "下一步", exact: true }).click();
  await page.getByRole("button", { name: /下一步/ }).click();
  await page
    .locator(".wizard-page input[maxlength='100']")
    .fill("浏览器生成作品");
  await page.getByRole("button", { name: /开始生成/ }).click();
  await expect(page.getByRole("button", { name: /确认创建/ })).toBeVisible();
  expect((await api("GET", "/creator/projects?q=浏览器生成作品")).total).toBe(
    0,
  );
  const response = page.waitForResponse(
    (r) =>
      r.url().endsWith("/api/creator/projects/wizard") &&
      r.request().method() === "POST",
  );
  await page.getByRole("button", { name: /确认创建/ }).click();
  const p = await (await response).json();
  created.push(p.id);
  await expect(
    page.getByRole("link", { name: "先玩一遍文字版" }),
  ).toBeVisible();
  const overview = await api("GET", `/creator/projects/${p.id}/overview`);
  expect(overview.stats).toMatchObject({
    characters: 2,
    scenes: 1,
    items: 1,
    shots: 7,
    endings: 2,
  });
  expect(generated).toBe(1);
});

test("full publish page updates a real version and exposes public playback without republishing on rerender", async ({
  page,
}) => {
  await goto(page, `/create/projects/${project}/publish`);
  const before = await api("GET", `/works/${project}`);
  const response = page.waitForResponse(
    (r) =>
      r.url().endsWith(`/projects/${project}/publish`) &&
      r.request().method() === "POST",
  );
  await page.getByRole("button", { name: /^发布第 \d+ 版$/ }).click();
  // 公开的作品先确认一步
  await page.getByRole("button", { name: "确认发布" }).click();
  const published = await (await response).json();
  expect(published.version).toBe(before.latestVersion + 1);
  await page.reload({ waitUntil: "networkidle" });
  expect((await api("GET", `/works/${project}`)).latestVersion).toBe(
    published.version,
  );
  await goto(page, `/works/${project}/play`);
  await expect(page.locator(".player-surface")).toBeVisible();
});

test("storyline switcher and browser history preserve the active graph and history panel", async ({
  page,
}) => {
  const base = `/creator/projects/${project}`;
  const lines = (await api("GET", `${base}/storylines`)).storylines;
  // The first save has no previous graph to archive; create one real history entry.
  const previous = await api("GET", `${base}/graph?storyline=${lines[0].slug}`);
  await api("PUT", `${base}/graph?storyline=${lines[0].slug}`, {
    baseVersion: previous.version,
    graph: previous.graph,
  });
  const extra = await api("POST", `${base}/storylines`, {
    title: "验收第二视角",
  });
  try {
    await goto(
      page,
      `/create/projects/${project}/graph?storyline=${lines[0].slug}`,
    );
    // 航标岛当前层胶囊的 ▾ 菜单切换同级剧情线（ADR-071）
    const select = page.locator(".isl-nav .nav-current");
    await select.click();
    await page
      .getByRole("menuitem", { name: "验收第二视角", exact: true })
      .click();
    await expect(page).toHaveURL(new RegExp(`storyline=${extra.slug}`));
    await expect(select).toContainText("验收第二视角");
    await page.reload({ waitUntil: "networkidle" });
    await expect(select).toContainText("验收第二视角");
    await page.goBack({ waitUntil: "networkidle" });
    await expect(select).toContainText(lines[0].title);
    await page.getByRole("button", { name: "历史版本", exact: true }).click();
    await expect(page.getByRole("dialog", { name: "历史版本" })).toBeVisible();
    await expect(
      page.getByRole("dialog").locator(".graph-panel-list li"),
    ).not.toHaveCount(0);
    await page.keyboard.press("Escape");
    await expect(page.getByRole("dialog")).toHaveCount(0);
  } finally {
    await api("DELETE", `${base}/storylines/${extra.slug}`);
  }
});

test("public remix copies the published snapshot into a separate editable project", async ({
  page,
}) => {
  await goto(page, `/?q=${encodeURIComponent("验收作品 21")}`);
  const response = page.waitForResponse(
    (r) =>
      r.url().endsWith(`/works/${project}/remix`) &&
      r.request().method() === "POST",
  );
  await page.getByRole("button", { name: "我要改编", exact: true }).click();
  const copied = await (await response).json();
  created.push(copied.projectId);
  expect(copied.projectId).not.toBe(project);
  await page.waitForURL(`**/create/projects/${copied.projectId}`);
  const detail = await api("GET", `/creator/projects/${copied.projectId}`);
  expect(detail.remixSource.projectId).toBe(project);
  expect(detail.status).toBe("draft");
});

test("playback persists independent draft/version saves and explains an incompatible save", async ({
  page,
}) => {
  const published = await api("GET", `/works/${project}`);
  const publicKey = `actiwave.save.${project}.v${published.latestVersion}`;
  const draftKey = `actiwave.save.${project}.draft`;
  await goto(page, `/works/${project}/play`);
  await page.getByRole("button", { name: "开始游戏", exact: true }).click();
  await expect
    .poll(() => page.evaluate((key) => localStorage.getItem(key), publicKey))
    .not.toBeNull();
  expect(
    await page.evaluate((key) => localStorage.getItem(key), draftKey),
  ).toBeNull();
  await goto(page, `/create/projects/${project}/play`);
  await page.getByRole("button", { name: "开始游戏", exact: true }).click();
  await expect
    .poll(() => page.evaluate((key) => localStorage.getItem(key), draftKey))
    .not.toBeNull();
  await page.reload({ waitUntil: "networkidle" });
  await page.getByRole("button", { name: "加载存档", exact: true }).click();
  await expect(
    page.getByRole("button", { name: "开始游戏", exact: true }),
  ).toHaveCount(0);
  await page.evaluate(
    (key) => localStorage.setItem(key, JSON.stringify({ incompatible: true })),
    publicKey,
  );
  await goto(page, `/works/${project}/play`);
  await page.getByRole("button", { name: "加载存档", exact: true }).click();
  await expect(
    page.getByText("存档无法读取（内容已更新），请重新开始", { exact: true }),
  ).toBeVisible();
});

/** 每一页在每种屏幕上:页脚、正文和卡片都不出画面。页面多,按屏幕分成两条跑,各自不超时 */
const LAYOUT_SIZES = {
  "common sizes": [
    [320, 780],
    [390, 844],
    [768, 1024],
    [1280, 800],
    [1440, 1000],
    [1920, 1080],
    [2560, 1440],
    [3440, 1440],
    [3840, 2160],
    [5120, 2880],
    [844, 390],
  ],
  "small-screen tiers": [
    // 小屏分档(ADR-052):手机竖屏 / 折叠竖握 / 手机横屏 / 折叠屏横屏 / 平板
    [375, 812],
    [430, 932],
    [720, 880],
    [812, 375],
    [932, 430],
    [841, 701],
    [880, 720],
    [1024, 768],
  ],
};
for (const [group, sizes] of Object.entries(LAYOUT_SIZES))
  test(`all route families keep the footer, content and cards inside the screen: ${group}`, async ({
    page,
  }) => {
    test.setTimeout(600_000);
    const errors: string[] = [];
    page.on("pageerror", (e) => errors.push(e.message));
    const base = `/create/projects/${project}`;
    const paths = [
      "/",
      "/login",
      "/register",
      "/creator/" + owner,
      "/account",
      "/wiki",
      "/wiki/first-work",
      "/create/new",
      "/create/projects",
      "/create/assets",
      "/create/tasks",
      "/create/quota",
      "/create/own-models",
      base,
      base + "/overview",
      base + "/publish",
      base + "/codex",
      base + "/frames",
      base + "/graph",
      base + "/graph?view=list",
      base + "/route",
      base + "/paths",
      base + "/graph/shot/" + shot,
    ];
    const tierOf = (w: number, h: number) =>
      w <= 760 ? "phone" : w <= 1023 && h <= 600 ? "phone-l" : w <= 1199 && h > 600 ? "fold" : "desktop";
    for (const [width, height] of sizes) {
      await page.setViewportSize({ width: width!, height: height! });
      for (const path of paths) {
        console.log(`layout ${width}×${height} ${path}`);
        await goto(page, path);
        // 页脚:桌面全站显示;非桌面档创作端不显示,手机横屏全站不显示(ADR-052);手机上的 Wiki 不显示(ADR-094)
        const tier = tierOf(width!, height!);
        const footerHidden =
          tier === "phone-l" ||
          (tier !== "desktop" && path.startsWith("/create")) ||
          (tier === "phone" && path.startsWith("/wiki"));
        if (footerHidden) {
          await expect(page.locator(".site-footer"), `${path} @ ${width}: footer hidden`).toBeHidden();
        } else {
          const footer = await page.locator(".site-footer").boundingBox();
          expect(
            footer!.y + footer!.height,
            `${path} @ ${width}: footer`,
          ).toBeCloseTo(height!, 0);
        }
        // 抽屉档位不常驻侧栏
        if (tier === "phone" || tier === "phone-l")
          await expect(page.locator(".admin-sidebar").first()).toBeHidden();
        expect(
          await page.evaluate(() => document.body.scrollWidth),
          `${path} @ ${width}: document overflow`,
        ).toBeLessThanOrEqual(width! + 1);
        const layout = (await page.locator(".admin-main").count())
          ? await page.locator(".admin-main").boundingBox()
          : null;
        if (layout) {
          expect(layout.x + layout.width).toBeLessThanOrEqual(width! + 1);
        }
        const card = page.locator(".content-card").first();
        if (await card.count()) {
          const box = await card.boundingBox();
          expect(
            box!.x + box!.width,
            `${path} @ ${width}: card overflow`,
          ).toBeLessThanOrEqual(width! + 1);
          expect(box!.width / box!.height).toBeCloseTo(0.8, 2);
        }
        const body = page
          .locator(".list-scroll,.shc-page,.entity-workspace")
          .first();
        if (await body.count())
          expect(
            (await body.boundingBox())!.height,
            `${path} @ ${width}: reachable content`,
          ).toBeGreaterThan(70);
      }
    }
    expect(errors).toEqual([]);
  });

// ---------- 小屏适配(ADR-052):用触屏手机上下文验收 ----------
/**
 * 手指竖划:逐步发 touchStart / touchMove / touchEnd,走浏览器真实的触屏滚动链,能测出 P-81 的滚动陷阱。
 * 不用 CDP 的 Input.synthesizeScrollGesture(touch):无头 Chromium 158 下它连普通长页面都划不动。
 */
async function touchDrag(cdp: CDPSession, x: number, y: number, dy: number) {
  await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x, y }] });
  for (let i = 1; i <= 10; i++)
    await cdp.send("Input.dispatchTouchEvent", {
      type: "touchMove",
      touchPoints: [{ x, y: y + (dy * i) / 10 }],
    });
  await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
}
async function phoneContext(
  browser: import("@playwright/test").Browser,
  baseURL: string | undefined,
  viewport = { width: 390, height: 844 },
) {
  const context = await browser.newContext({
    baseURL,
    viewport,
    hasTouch: true,
    isMobile: true,
  });
  await context.addInitScript((value) => {
    localStorage.setItem("actiwave.token", value);
    // 桌面上开过资产栏:手机仍应默认收起(P-78)
    localStorage.setItem("actiwave.assetDock.open", "1");
  }, token);
  await context.route("**/api/**/generate*", (route) => route.abort("blockedbyclient"));
  await context.route("**/api/**/polish", (route) => route.abort("blockedbyclient"));
  return context;
}

test("small screens: story list, long-press menu and touch node bar", async ({
  browser,
  baseURL,
}) => {
  const context = await phoneContext(browser, baseURL);
  const page = await context.newPage();
  await goto(page, `/create/projects/${project}/graph`);
  await expect(page.locator(".story-list")).toBeVisible();
  await expect(page.locator(".story-row").filter({ hasText: "结局" })).toContainText("灯塔");
  await expect(page.locator(".project-tabbar")).toBeVisible();
  await expect(page.locator(".asset-dock")).toHaveCount(0);

  await page.getByRole("radio", { name: "图", exact: true }).click();
  const pane = page.locator(".react-flow__pane");
  const box = (await pane.boundingBox())!;
  const at = { clientX: box.x + 24, clientY: box.y + box.height - 140 };
  await pane.dispatchEvent("pointerdown", { pointerType: "touch", isPrimary: true, ...at });
  await page.waitForTimeout(700);
  await pane.dispatchEvent("pointerup", { pointerType: "touch", isPrimary: true, ...at });
  await expect(page.locator(".graph-contextmenu")).toBeVisible();
  await page.locator(".react-flow__node-ending").tap();
  await expect(page.locator(".touch-node-bar")).toContainText("打开分镜");
  // 手机竖屏画布只看:操作条不给删除
  await expect(page.locator(".touch-node-bar")).not.toContainText("删除");
  await context.close();
});

test("small screens: tap-to-place an image onto a character, then undo", async ({
  browser,
  baseURL,
}) => {
  const upload = await request.fetch(`/api/creator/projects/${project}/assets/upload`, {
    method: "POST",
    headers: { authorization: `Bearer ${token}` },
    multipart: {
      files: {
        name: "tap-place.png",
        mimeType: "image/png",
        buffer: Buffer.from(
          "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
          "base64",
        ),
      },
    },
  });
  expect(upload.ok(), await upload.text()).toBeTruthy();
  // 平板:资产栏是抽屉,拿起一张图再点要放的地方;手机上从图片页里选
  const context = await phoneContext(browser, baseURL, { width: 1000, height: 760 });
  const page = await context.newPage();
  await goto(page, `/create/projects/${project}/codex`);
  await expect(page.locator(".cast-card")).toBeVisible();
  await page.locator(".asset-dock-tab").click();
  await page.locator(".asset-dock .asset-file-card").filter({ hasText: "tap-place" }).click();
  // 拿起后抽屉收起,放置条提示,能放的地方亮起来
  await expect(page.locator(".asset-dock")).toHaveCount(0);
  await expect(page.locator(".asset-place-bar")).toContainText("tap-place");
  const hero = page.locator(".cast-hero.armed");
  await expect(hero).toBeVisible();
  await hero.tap();
  await expect(page.locator(".cast-hero-image img")).toBeVisible();
  await expect(page.locator(".asset-place-bar")).toHaveCount(0);
  const toast = page.locator(".cast-toast");
  await expect(toast).toContainText("定妆照换成了「tap-place");
  await toast.getByRole("button", { name: "撤销" }).click();
  await expect(page.locator(".cast-hero-image")).toHaveCount(0);
  await context.close();
});

test("small screens: the cast page on a phone edits in a sheet, Back closes one layer at a time", async ({
  browser,
  baseURL,
}) => {
  const context = await phoneContext(browser, baseURL);
  const page = await context.newPage();
  await goto(page, `/create/projects/${project}/codex`);
  await expect(page.locator(".cast-phone")).toBeVisible();
  await expect(page.locator(".project-tabbar")).toBeVisible();
  await page.locator(".cast-phone-rows .shp-li").filter({ hasText: "台词" }).tap();
  const sheet = page.getByRole("dialog");
  await sheet.getByRole("textbox", { name: "经典台词" }).fill("灯还亮着。");
  await sheet.getByRole("button", { name: "完成" }).tap();
  await expect(sheet).toHaveCount(0);
  await expect(page.locator(".cast-phone-rows")).toContainText("灯还亮着。");
  await expect(page.locator(".shp-top .cast-save")).toHaveText("已保存");
  await page.locator(".cast-hero").getByRole("button", { name: "改提示词" }).tap();
  await expect(page.locator(".cast-phone-head")).toContainText("1 / 6");
  await page.getByRole("button", { name: "改画面提示词" }).tap();
  await expect(sheet).toBeVisible();
  await page.goBack();
  await expect(sheet).toHaveCount(0);
  await expect(page.locator(".cast-phone-head")).toBeVisible();
  await page.goBack();
  await expect(page.locator(".cast-phone-head")).toHaveCount(0);
  await expect(page.locator(".cast-phone-rows")).toBeVisible();
  await context.close();
});

test("small screens: a shot on a landscape phone is a view-only player with text beside it", async ({
  browser,
  baseURL,
}) => {
  const context = await phoneContext(browser, baseURL, { width: 812, height: 375 });
  const page = await context.newPage();
  await goto(page, `/create/projects/${project}/graph/shot/${shot}?edit=beat:beat_test`);
  await expect(page.locator(".admin-sidebar").first()).toBeHidden();
  await expect(page.locator(".site-footer")).toBeHidden();
  await expect(page.locator(".asset-dock-tab")).toBeHidden();
  await expect(page.locator(".react-flow")).toHaveCount(0);
  const view = page.locator(".shp");
  await expect(view.getByRole("heading", { name: "第 1 拍" })).toBeVisible();
  await expect(view.getByText("看见灯塔。")).toBeVisible();
  await expect(view.getByText("要改内容，把手机竖过来")).toBeVisible();
  await expect(view.locator("input, textarea, select")).toHaveCount(0);
  await expect(view.getByRole("button", { name: /生成|加一句|更多|删除|添加/ })).toHaveCount(0);
  await context.close();
});

test("small screens: a shot on a portrait phone is a list; tapping a beat opens a full-screen page that saves edits; Back goes one step at a time", async ({
  browser,
  baseURL,
}) => {
  const context = await phoneContext(browser, baseURL, { width: 390, height: 844 });
  const page = await context.newPage();
  const beats = async () => (await api("GET", `/creator/projects/${project}/shots/${shot}`)).shot.beats as Array<{ id: string; sfx: string; shotSize: string }>;
  await goto(page, `/create/projects/${project}/graph/shot/${shot}`);
  const view = page.locator(".shp");
  await expect(view.getByRole("heading", { name: "灯塔" })).toBeVisible();
  await expect(page.locator(".react-flow")).toHaveCount(0);
  // 站点页头和底部标签栏让位,整页归这一镜
  const box = (await view.boundingBox())!;
  expect([box.x, box.y, box.width, box.height].map(Math.round)).toEqual([0, 0, 390, 844]);

  await view.getByText("看见灯塔。").tap();
  await expect(view.getByRole("heading", { name: "第 1 拍" })).toBeVisible();
  // 文字在全屏里写,停手自动保存
  await view.getByRole("button", { name: "音效：没写" }).tap();
  await view.getByRole("textbox").fill("海浪声");
  await view.getByRole("button", { name: "完成" }).tap();
  await expect(view.getByRole("button", { name: "音效：海浪声" })).toBeVisible();
  await expect.poll(async () => (await beats())[0]!.sfx).toBe("海浪声");
  // 低频设置从底部弹出;系统返回先收弹出,再回列表
  await view.getByRole("button", { name: /^镜头 .*秒/ }).tap();
  const sheet = view.getByRole("dialog");
  await sheet.getByRole("radio", { name: "特写", exact: true }).tap();
  await expect.poll(async () => (await beats())[0]!.shotSize).toBe("特写");
  await page.goBack();
  await expect(sheet).toHaveCount(0);
  await expect(view.getByRole("heading", { name: "第 1 拍" })).toBeVisible();
  await page.goBack();
  await expect(view.getByRole("heading", { name: "灯塔" })).toBeVisible();

  // 加一拍会打开它;删掉后回到列表,提示条上能撤销
  await view.getByRole("button", { name: "添加" }).tap();
  await sheet.getByRole("button", { name: /^节拍/ }).tap();
  await expect(view.getByRole("heading", { name: "第 2 拍" })).toBeVisible();
  await expect.poll(async () => (await beats()).length).toBe(2);
  await view.getByRole("button", { name: "更多", exact: true }).tap();
  await sheet.getByRole("button", { name: /删除这一拍/ }).tap();
  await sheet.getByRole("button", { name: "再点一次确认" }).tap();
  await expect(view.getByRole("heading", { name: "灯塔" })).toBeVisible();
  await expect(view.getByText("已删除第 2 拍")).toBeVisible();
  await expect.poll(async () => (await beats()).length).toBe(1);
  await context.close();
});

test("small screens: a beat without a first frame asks before generating, with 先出首帧 first", async ({
  browser,
  baseURL,
}) => {
  const context = await phoneContext(browser, baseURL, { width: 390, height: 844 });
  const page = await context.newPage();
  await page.route(/\/beats\/beat_test\/video$/, (route) => route.fulfill({ json: { status: "confirm", questions: [{ kind: "noImage", message: "这一拍没有接首帧" }] } }));
  await goto(page, `/create/projects/${project}/graph/shot/${shot}`);
  const view = page.locator(".shp");
  await view.getByRole("button", { name: "接首帧" }).tap();
  const sheet = view.getByRole("dialog");
  await expect(sheet.getByRole("heading", { name: "接第 1 拍的首帧" })).toBeVisible();
  await expect(sheet.getByRole("button", { name: /^AI 出图/ })).toBeVisible();
  await page.goBack();
  await expect(sheet).toHaveCount(0);
  await view.getByRole("button", { name: "生成视频" }).tap();
  await expect(sheet.getByRole("heading", { name: "这一拍没有接首帧" })).toBeVisible();
  await expect(sheet.getByRole("button", { name: "先出首帧" })).toBeVisible();
  await sheet.getByRole("button", { name: "取消" }).tap();
  await expect(sheet).toHaveCount(0);
  await context.close();
});

/**
 * 滚动陷阱(P-81):带 overscroll-behavior-y: contain 的滚动容器自己纵向滚不动(只横向滚、或内容放得下),
 * 外层却还能纵向滚——从它上面起手的竖划被截住,表现为「第一下能划,之后划不动」。
 */
function scrollTraps(page: Page) {
  return page.evaluate(() => {
    const canScrollY = (el: Element) =>
      /auto|scroll/.test(getComputedStyle(el).overflowY) && el.scrollHeight > el.clientHeight + 1;
    const traps: string[] = [];
    for (const el of document.querySelectorAll<HTMLElement>("*")) {
      const cs = getComputedStyle(el);
      if (cs.overscrollBehaviorY === "auto" || canScrollY(el)) continue;
      const container = [cs.overflowX, cs.overflowY].some((v) => /auto|scroll|hidden/.test(v));
      if (!container || el.getBoundingClientRect().height < 30) continue;
      let outer = el.parentElement;
      while (outer && !canScrollY(outer)) outer = outer.parentElement;
      if (outer) traps.push(`.${el.className} in .${outer.className}`);
    }
    return traps;
  });
}

test("small screens: vertical swipes keep scrolling the page after the first one (P-81)", async ({
  browser,
  baseURL,
}) => {
  // 手机竖屏:列表卡片区只横向滚,连续竖划都要滚动整页
  const context = await phoneContext(browser, baseURL);
  const page = await context.newPage();
  const cdp = await context.newCDPSession(page);
  await goto(page, "/create/projects");
  const list = page.locator(".list-view");
  const cards = page.locator(".list-scroll");
  const tops: number[] = [await list.evaluate((el) => el.scrollTop)];
  for (let i = 0; i < 3; i++) {
    const box = (await cards.boundingBox())!;
    await touchDrag(cdp, box.x + box.width / 2, Math.max(box.y + 40, 300), -150);
    await page.waitForTimeout(300);
    tops.push(await list.evaluate((el) => el.scrollTop));
  }
  for (let i = 1; i < tops.length; i++) expect(tops[i], `swipe ${i}: ${tops}`).toBeGreaterThan(tops[i - 1]!);
  await context.close();

  // 手机竖屏、手机横屏、折叠屏展开(竖握 / 横握):各页都不能有滚动陷阱
  for (const viewport of [
    { width: 390, height: 844 },
    { width: 812, height: 375 },
    { width: 884, height: 1104 },
    { width: 1000, height: 760 },
  ]) {
    const ctx = await phoneContext(browser, baseURL, viewport);
    const p = await ctx.newPage();
    for (const path of [
      "/",
      "/create/projects",
      `/create/projects/${project}/codex`,
      `/create/projects/${project}/graph/shot/${shot}`,
      `/create/projects/${project}/overview`,
    ]) {
      await goto(p, path);
      expect(await scrollTraps(p), `${path} @ ${viewport.width}x${viewport.height}`).toEqual([]);
    }
    await ctx.close();
  }
});

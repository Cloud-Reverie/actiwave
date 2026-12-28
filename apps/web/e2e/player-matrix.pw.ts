import { test, expect, type Page } from "@playwright/test";

/**
 * 播放器截图矩阵（播放器皮肤执行计划 A0）：主题 × 尺寸 × 语言，每组截标题、旁白、设置、对白、展开的操作栏、退出确认、选择卡、结局、回廊九个画面，
 * 另有选角画面（cast=1）、带结局信息的结局画面（ending=info）、图鉴（codex=1：带入口的标题画面与图鉴页）
 * 与出场与收录（codex=live：词条提示、图鉴小卡、人物出场卡与物品提示）、图鉴自定义名称（labels=1，只截中文）、
 * 身份卡（cast=1&codex=live：选角后亮出主角的头衔与一句介绍）、回响（echo=1：结局页的「聆听回响」与回响面板），后六项见 ADR-063；
 * 章节结算（recap=voice|text：跨章的结算页与顶栏章名、结局页的「继续」、结局之后的结算页，ADR-064）、
 * 回廊一章一卷（chapters / chapters-locked：章节列表、分章画卷与卷尾出口，ADR-064 E6）与章节画卷背景（chapter-backdrop，E7）。
 * 渲染的是播放器试衣间（packages/runtime-react/lab，`pnpm --filter @actiwave/runtime-react lab`）里的固定示例作品，
 * 不登录、不连数据库、不触发生成。时钟由 Playwright 接管，自动播放与淡入淡出只在显式推进时发生。
 * 只在设置 UI_VISUAL_DIR 与 PLAYER_LAB_URL 时运行；基线写在 UI_VISUAL_DIR（仓库外），首次运行加 --update-snapshots。
 * 规则：无主题（none）的截图在皮肤改造期间必须零差异。
 */
const dir = process.env.UI_VISUAL_DIR;
const lab = process.env.PLAYER_LAB_URL;
test.skip(!dir || !lab, "Set UI_VISUAL_DIR and PLAYER_LAB_URL");

const THEMES = (process.env.PLAYER_THEMES ?? "none,lingbo,neon,tang,steampunk,future,extreme").split(",");
const SIZES = [
  { name: "desktop", width: 1280, height: 720 },
  // 短边 < 500 px：紧凑模式（ADR-047）
  { name: "compact", width: 844, height: 390 },
] as const;
const LANGS = ["zh", "en"] as const;

const LABEL = {
  zh: { start: "开始游戏", gallery: "剧情回廊", exit: "结束游戏", keepPlaying: "继续游戏", codex: "图鉴", claim: "领取身份", echoes: "聆听回响", next: "下一章", cont: "继续", openGallery: "打开剧情回廊", controls: "展开操作栏" },
  en: { start: "Start", gallery: "Story Gallery", exit: "Quit", keepPlaying: "Keep playing", codex: "Codex", claim: "Take this role", echoes: "Echoes", next: "Next chapter", cont: "Continue", openGallery: "Open story gallery", controls: "Show controls" },
} as const;

/** 推进假时钟，让淡入、过渡和图片解码落定；示例作品每拍 8 秒，不会触发自动播放 */
async function settle(page: Page) {
  await page.clock.runFor(2_000);
  await page.evaluate(() => document.fonts.ready);
  await page.evaluate(() => Promise.all([...document.images].map((img) => img.decode().catch(() => undefined))));
  await page.clock.runFor(500);
}

async function shoot(page: Page, name: string, failures: string[]) {
  await settle(page);
  try {
    await expect(page).toHaveScreenshot(`player-${name}.png`, {
      animations: "disabled",
      caret: "hide",
      maxDiffPixels: 20,
      threshold: Number(process.env.UI_VISUAL_THRESHOLD ?? 0.2),
    });
  } catch (e) {
    failures.push(`${name}: ${(e as Error).message.split("\n")[0]}`);
  }
}

/** 出场卡与提示有时限（约 3 秒）：换拍后只走 0.5 秒就截 */
async function shootSoon(page: Page, name: string, failures: string[]) {
  await page.clock.runFor(500);
  await page.evaluate(() => document.fonts.ready);
  await page.evaluate(() => Promise.all([...document.images].map((img) => img.decode().catch(() => undefined))));
  try {
    await expect(page).toHaveScreenshot(`player-${name}.png`, { animations: "disabled", caret: "hide", maxDiffPixels: 20, threshold: Number(process.env.UI_VISUAL_THRESHOLD ?? 0.2) });
  } catch (e) {
    failures.push(`${name}: ${(e as Error).message.split("\n")[0]}`);
  }
}

/** 点画面推进一拍（点在上方三分之一处，避开对白框与选择卡） */
async function advance(page: Page) {
  const size = page.viewportSize()!;
  await page.mouse.click(size.width / 2, size.height / 4);
}

for (const theme of THEMES) {
  for (const size of SIZES) {
    for (const lang of LANGS) {
      const id = `${theme}-${size.name}-${lang}`;
      test(`player ${id}`, async ({ page }) => {
        test.setTimeout(120_000);
        const failures: string[] = [];
        await page.clock.install({ time: new Date("2026-11-27T12:00:00Z") });
        await page.setViewportSize({ width: size.width, height: size.height });
        await page.goto(`${lab}/?theme=${theme}&lang=${lang}`);
        await expect(page.getByRole("button", { name: LABEL[lang].start, exact: true })).toBeVisible();
        await shoot(page, `${id}-title`, failures);

        await page.getByRole("button", { name: LABEL[lang].start, exact: true }).click();
        await shoot(page, `${id}-narration`, failures);

        // 设置页（Esc 开关）与退出确认（B1：底板随 player.panel）
        await page.keyboard.press("Escape");
        await expect(page.getByRole("dialog")).toBeVisible();
        await shoot(page, `${id}-settings`, failures);
        await page.keyboard.press("Escape");
        await expect(page.getByRole("dialog")).toHaveCount(0);

        await advance(page);
        await settle(page);
        await shoot(page, `${id}-dialogue`, failures);

        // 操作栏平时只有一个开关钮（ADR-100），点开才有结束键
        await page.getByRole("button", { name: LABEL[lang].controls, exact: true }).click();
        await shoot(page, `${id}-controls`, failures);
        // 结束键是图标按钮，按无障碍名称找（早先是「✕」字符）
        await page.getByRole("button", { name: LABEL[lang].exit, exact: true }).click();
        await expect(page.getByRole("alertdialog")).toBeVisible();
        await shoot(page, `${id}-exit`, failures);
        await page.getByRole("button", { name: LABEL[lang].keepPlaying, exact: true }).click();
        await expect(page.getByRole("alertdialog")).toHaveCount(0);

        await advance(page);
        await expect(page.getByRole("button", { name: "随她上楼" })).toBeVisible();
        await shoot(page, `${id}-choices`, failures);

        await page.getByRole("button", { name: "随她上楼" }).click();
        await settle(page);
        await advance(page); // s2 → endA 的唯一一拍
        await settle(page);
        await advance(page); // 结局拍播完 → 结局画面
        await expect(page.getByText("灯火可亲").first()).toBeVisible();
        await shoot(page, `${id}-ending`, failures);

        await page.getByRole("button", { name: LABEL[lang].gallery, exact: true }).click();
        await shoot(page, `${id}-gallery`, failures);

        expect(failures).toEqual([]);
      });

      // 结局信息（ADR-063）：提示、去关键选择处、普通结局基调
      test(`player ${id} ending-info`, async ({ page }) => {
        test.setTimeout(60_000);
        const failures: string[] = [];
        await page.clock.install({ time: new Date("2026-11-27T12:00:00Z") });
        await page.setViewportSize({ width: size.width, height: size.height });
        await page.goto(`${lab}/?theme=${theme}&lang=${lang}&ending=info`);
        await page.getByRole("button", { name: LABEL[lang].start, exact: true }).click();
        await settle(page);
        await advance(page);
        await settle(page);
        await advance(page);
        await page.getByRole("button", { name: "随她上楼" }).click();
        await settle(page);
        await advance(page);
        await settle(page);
        await advance(page);
        await expect(page.getByText("灯火可亲").first()).toBeVisible();
        await shoot(page, `${id}-ending-info`, failures);
        expect(failures).toEqual([]);
      });

      // 剧情线画卷背景（ADR-063 C9）：回廊优先用本线自己的全景（试衣间借蒸汽朋克的图），竖屏用竖版
      test(`player ${id} line-backdrop`, async ({ page }) => {
        test.setTimeout(60_000);
        const failures: string[] = [];
        await page.clock.install({ time: new Date("2026-11-27T12:00:00Z") });
        await page.setViewportSize({ width: size.width, height: size.height });
        await page.goto(`${lab}/?theme=${theme}&lang=${lang}&backdrop=line`);
        await page.getByRole("button", { name: new RegExp(`^${LABEL[lang].gallery}`) }).click();
        await expect(page.locator("[data-panorama]")).toHaveCount(1);
        await shoot(page, `${id}-line-backdrop`, failures);
        expect(failures).toEqual([]);
      });

      // 回响（ADR-063 C7）：结局页多一个「聆听回响」；面板里一句有配音（语音条）、一句只有文字
      test(`player ${id} echoes`, async ({ page }) => {
        test.setTimeout(60_000);
        const failures: string[] = [];
        await page.clock.install({ time: new Date("2026-11-27T12:00:00Z") });
        await page.setViewportSize({ width: size.width, height: size.height });
        await page.goto(`${lab}/?theme=${theme}&lang=${lang}&echo=1`);
        await page.getByRole("button", { name: LABEL[lang].start, exact: true }).click();
        await settle(page);
        await advance(page);
        await settle(page);
        await advance(page);
        await page.getByRole("button", { name: "随她上楼" }).click();
        await settle(page);
        await advance(page);
        await settle(page);
        await advance(page);
        const listen = page.getByRole("button", { name: LABEL[lang].echoes, exact: true });
        await expect(listen).toBeVisible();
        await shoot(page, `${id}-echoes-ending`, failures);
        await listen.click();
        await expect(page.getByRole("dialog")).toBeVisible();
        await shoot(page, `${id}-echoes`, failures);
        await page.keyboard.press("Escape");
        await expect(page.getByRole("dialog")).toHaveCount(0);
        expect(failures).toEqual([]);
      });

      // 章节结算（ADR-064 E5）：跨章的结算页（苏绾的评语有配音、新收入图鉴）、结局页只剩「继续」、结局之后的结算页
      test(`player ${id} recap`, async ({ page }) => {
        test.setTimeout(60_000);
        const failures: string[] = [];
        await page.clock.install({ time: new Date("2026-11-27T12:00:00Z") });
        await page.setViewportSize({ width: size.width, height: size.height });
        await page.goto(`${lab}/?theme=${theme}&lang=${lang}&recap=voice&codex=live`);
        await page.getByRole("button", { name: LABEL[lang].start, exact: true }).click();
        await settle(page);
        await advance(page);
        await settle(page);
        await advance(page);
        await page.clock.runFor(3_000); // 等苏绾的出场卡与腰牌提示播完
        await page.getByRole("button", { name: "随她上楼" }).click();
        await expect(page.locator('[data-recap="next"]')).toBeVisible();
        await shoot(page, `${id}-recap`, failures);
        await page.getByRole("button", { name: LABEL[lang].next, exact: true }).click();
        await settle(page);
        await advance(page);
        await settle(page);
        await advance(page);
        const cont = page.locator("[data-end-continue]");
        await expect(cont).toBeVisible();
        await shoot(page, `${id}-recap-continue`, failures);
        await cont.click();
        await expect(page.locator('[data-recap="ending"]')).toBeVisible();
        await shoot(page, `${id}-recap-ending`, failures);
        expect(failures).toEqual([]);
      });

      // 章节结算没有配音：评语只有文字；顶栏章名（没开图鉴，画面上没有出场卡）
      test(`player ${id} recap-text`, async ({ page }) => {
        test.setTimeout(60_000);
        const failures: string[] = [];
        await page.clock.install({ time: new Date("2026-11-27T12:00:00Z") });
        await page.setViewportSize({ width: size.width, height: size.height });
        await page.goto(`${lab}/?theme=${theme}&lang=${lang}&recap=text`);
        await page.getByRole("button", { name: LABEL[lang].start, exact: true }).click();
        await settle(page);
        await advance(page);
        await settle(page);
        await advance(page);
        await expect(page.locator("[data-hud-chapter]")).toBeVisible();
        await shoot(page, `${id}-recap-hud`, failures);
        await page.getByRole("button", { name: "随她上楼" }).click();
        await expect(page.locator('[data-recap="next"]')).toBeVisible();
        await shoot(page, `${id}-recap-text`, failures);
        expect(failures).toEqual([]);
      });

      // 回廊一章一卷（ADR-064 E6）：没玩过时的章节列表（第二章未解锁）与第一章画卷（卷尾出口未解锁）
      test(`player ${id} chapters-locked`, async ({ page }) => {
        test.setTimeout(60_000);
        const failures: string[] = [];
        await page.clock.install({ time: new Date("2026-11-27T12:00:00Z") });
        await page.setViewportSize({ width: size.width, height: size.height });
        await page.goto(`${lab}/?theme=${theme}&lang=${lang}&recap=text`);
        await page.getByRole("button", { name: new RegExp(`^${LABEL[lang].gallery}`) }).click();
        await expect(page.locator('[data-chapter-card="locked"]')).toHaveCount(1);
        await shoot(page, `${id}-chapters-locked`, failures);
        await page.locator('[data-chapter-card="open"] button').first().click();
        await expect(page.locator('[data-chapter-exit="locked"]')).toHaveCount(1);
        await shoot(page, `${id}-chapter-exit-locked`, failures);
        expect(failures).toEqual([]);
      });

      // 章节画卷背景（ADR-064 E7）：本线是蒸汽朋克的全景，第一章另设未来科技的全景；章节列表用本线的，点开第一章换成本章的
      test(`player ${id} chapter-backdrop`, async ({ page }) => {
        test.setTimeout(60_000);
        const failures: string[] = [];
        await page.clock.install({ time: new Date("2026-11-27T12:00:00Z") });
        await page.setViewportSize({ width: size.width, height: size.height });
        await page.goto(`${lab}/?theme=${theme}&lang=${lang}&recap=text&backdrop=chapter`);
        await page.getByRole("button", { name: new RegExp(`^${LABEL[lang].gallery}`) }).click();
        await expect(page.locator('[data-chapter-card="locked"]')).toHaveCount(1);
        await expect(page.locator("[data-panorama]")).toHaveAttribute("style", /steampunk/);
        await page.locator('[data-chapter-card="open"] button').first().click();
        await expect(page.locator('[data-chapter-exit="locked"]')).toHaveCount(1);
        await expect(page.locator("[data-panorama]")).toHaveAttribute("style", /future-tech/);
        await shoot(page, `${id}-chapter-backdrop`, failures);
        expect(failures).toEqual([]);
      });

      // 玩进第二章后：游戏里打开回廊直接到本章；章节列表（你在这里、回看结算）；第一章画卷的出口能去第二章
      test(`player ${id} chapters`, async ({ page }) => {
        test.setTimeout(60_000);
        const failures: string[] = [];
        await page.clock.install({ time: new Date("2026-11-27T12:00:00Z") });
        await page.setViewportSize({ width: size.width, height: size.height });
        await page.goto(`${lab}/?theme=${theme}&lang=${lang}&recap=text`);
        await page.getByRole("button", { name: LABEL[lang].start, exact: true }).click();
        await settle(page);
        await advance(page);
        await settle(page);
        await advance(page);
        await page.getByRole("button", { name: "随她上楼" }).click();
        await expect(page.locator('[data-recap="next"]')).toBeVisible();
        await page.getByRole("button", { name: LABEL[lang].next, exact: true }).click();
        await settle(page);
        await page.getByRole("button", { name: LABEL[lang].controls, exact: true }).click();
        await page.getByRole("button", { name: LABEL[lang].openGallery, exact: true }).click();
        await expect(page.locator("[data-chapter-list]")).toBeVisible();
        await shoot(page, `${id}-chapter-here`, failures);
        await page.locator("[data-chapter-list]").click();
        await expect(page.locator('[data-chapter-card="open"]')).toHaveCount(2);
        await shoot(page, `${id}-chapters`, failures);
        await page.locator('[data-chapter-card="open"] button').first().click();
        await expect(page.locator('[data-chapter-exit="open"]')).toHaveCount(1);
        await shoot(page, `${id}-chapter-scroll`, failures);
        expect(failures).toEqual([]);
      });

      // 图鉴（ADR-063）：三种标题页都有入口；sidebar 与 book（唐·宫阙）两种图鉴页
      test(`player ${id} codex`, async ({ page }) => {
        test.setTimeout(60_000);
        const failures: string[] = [];
        await page.clock.install({ time: new Date("2026-11-27T12:00:00Z") });
        await page.setViewportSize({ width: size.width, height: size.height });
        await page.goto(`${lab}/?theme=${theme}&lang=${lang}&codex=1`);
        const entry = page.getByRole("button", { name: LABEL[lang].codex });
        await expect(entry).toBeVisible();
        await shoot(page, `${id}-codex-title`, failures);
        await entry.click();
        await expect(page.getByRole("dialog")).toBeVisible();
        await shoot(page, `${id}-codex`, failures);
        expect(failures).toEqual([]);
      });

      // 图鉴自定义名称（ADR-063 C3）：标题与人物分类取满 8 个字，看入口与分类标签的排版；英文界面只是未填项换英文默认名，单测覆盖
      if (lang === "zh")
        test(`player ${id} codex-labels`, async ({ page }) => {
          test.setTimeout(60_000);
          const failures: string[] = [];
          await page.clock.install({ time: new Date("2026-11-27T12:00:00Z") });
          await page.setViewportSize({ width: size.width, height: size.height });
          await page.goto(`${lab}/?theme=${theme}&lang=${lang}&codex=1&labels=1`);
          const entry = page.getByRole("button", { name: "上元灯市风物图志" });
          await expect(entry).toBeVisible();
          await shoot(page, `${id}-codex-labels-title`, failures);
          await entry.click();
          await expect(page.getByRole("dialog", { name: "上元灯市风物图志" })).toBeVisible();
          await shoot(page, `${id}-codex-labels`, failures);
          expect(failures).toEqual([]);
        });

      // 出场与收录（ADR-063 C2b）：第一拍提示词条「上元」、点高亮的「宫门」开小卡；第二拍苏绾出场卡与腰牌提示
      test(`player ${id} codex-live`, async ({ page }) => {
        test.setTimeout(60_000);
        const failures: string[] = [];
        await page.clock.install({ time: new Date("2026-11-27T12:00:00Z") });
        await page.setViewportSize({ width: size.width, height: size.height });
        await page.goto(`${lab}/?theme=${theme}&lang=${lang}&codex=live`);
        await page.getByRole("button", { name: LABEL[lang].start, exact: true }).click();
        await expect(page.locator("[data-codex-toast=lantern]")).toBeVisible();
        await shootSoon(page, `${id}-codex-toast`, failures);
        await page.clock.runFor(3_000); // 等词条提示播完（每拍 8 秒，不会自动推进）
        await page.locator("[data-codex-mark=palace]").first().click();
        await expect(page.getByRole("dialog")).toBeVisible();
        await shoot(page, `${id}-codex-peek`, failures);
        await page.keyboard.press("Escape");
        await expect(page.getByRole("dialog")).toHaveCount(0);
        await advance(page);
        await expect(page.locator("[data-codex-intro=su]")).toBeVisible();
        await shootSoon(page, `${id}-codex-intro`, failures);
        expect(failures).toEqual([]);
      });

      test(`player ${id} select`, async ({ page }) => {
        const failures: string[] = [];
        await page.clock.install({ time: new Date("2026-11-27T12:00:00Z") });
        await page.setViewportSize({ width: size.width, height: size.height });
        await page.goto(`${lab}/?theme=${theme}&lang=${lang}&cast=1`);
        await page.getByRole("button", { name: LABEL[lang].start, exact: true }).click();
        await expect(page.getByRole("button", { name: /苏绾/ })).toBeVisible();
        await shoot(page, `${id}-select`, failures);
        expect(failures).toEqual([]);
      });

      // 身份卡（ADR-063 C6）：主角的图鉴资料有头衔或一句介绍时，选角后先亮身份卡，领取后才开场
      test(`player ${id} identity`, async ({ page }) => {
        const failures: string[] = [];
        await page.clock.install({ time: new Date("2026-11-27T12:00:00Z") });
        await page.setViewportSize({ width: size.width, height: size.height });
        await page.goto(`${lab}/?theme=${theme}&lang=${lang}&cast=1&codex=live`);
        await page.getByRole("button", { name: LABEL[lang].start, exact: true }).click();
        await page.getByRole("button", { name: /林照/ }).click();
        await expect(page.locator("[data-identity]")).toBeVisible();
        await shoot(page, `${id}-identity`, failures);
        await page.getByRole("button", { name: LABEL[lang].claim }).click();
        await expect(page.locator("[data-identity]")).toHaveCount(0);
        expect(failures).toEqual([]);
      });
    }
  }
}

// 人名题卡（ADR-063 C6）每次播到都亮，回廊「回看这一幕」也亮；回看不收录、不出自动出场卡。
// 二期验收发现回看时题卡不亮（回看不算在播，题卡跟着被跳过）。只验行为，不截图。
test("player name-card rewatch", async ({ page }) => {
  test.setTimeout(60_000);
  await page.clock.install({ time: new Date("2026-11-27T12:00:00Z") });
  await page.setViewportSize({ width: 1280, height: 720 });
  await page.goto(`${lab}/?lang=zh&codex=live&namecard=1`);
  await page.getByRole("button", { name: LABEL.zh.start, exact: true }).click();
  await settle(page);
  await advance(page);
  await settle(page);
  await advance(page);
  await page.getByRole("button", { name: "随她上楼" }).click();
  const card = page.locator('[data-codex-intro="lin"]');
  await expect(card).toContainText("金吾卫中郎将·等信人");
  await page.clock.runFor(5_000);
  await expect(card).toHaveCount(0);
  await page.getByRole("button", { name: LABEL.zh.controls, exact: true }).click();
  await page.getByRole("button", { name: LABEL.zh.openGallery, exact: true }).click();
  await settle(page);
  await page.getByRole("button", { name: "回看这一幕", exact: true }).click();
  await expect(card).toContainText("金吾卫中郎将·等信人");
});

// 操作栏收放（ADR-100）：平时只有开关钮；点画面先收起、不推进剧情；自动播放和静音点了不收；没有操作自己收起；
// Esc 打开设置时一并收起。每种控件版式各跑一遍（tang 是 buttons，nautilus 是 strip）。只验行为，不截图。
for (const theme of ["tang", "nautilus"]) {
  test(`player controls collapse ${theme}`, async ({ page }) => {
    test.setTimeout(60_000);
    await page.clock.install({ time: new Date("2026-11-27T12:00:00Z") });
    await page.setViewportSize({ width: 844, height: 390 });
    await page.goto(`${lab}/?theme=${theme}&lang=zh`);
    await page.getByRole("button", { name: LABEL.zh.start, exact: true }).click();
    await settle(page);
    const bar = page.locator("[data-controls]");
    const buttons = bar.getByRole("button");
    const toggle = page.locator("[data-controls-toggle]");
    const auto = bar.getByRole("button", { name: /^自动播放/ });
    await expect(buttons).toHaveCount(1);
    await expect(toggle).toHaveAttribute("aria-expanded", "false");

    // 开关钮展开前后在同一个位置
    const at = await toggle.boundingBox();
    await toggle.click();
    await expect(toggle).toHaveAttribute("aria-expanded", "true");
    expect(await toggle.boundingBox()).toEqual(at);

    // 关掉自动播放（免得下面推进时钟时换拍），操作栏还开着；鼠标停在上面不会自己收
    await auto.click();
    await expect(auto).toHaveAttribute("aria-pressed", "false");
    await page.clock.runFor(8_000);
    await expect(auto).toBeVisible();

    // 点画面：先收起，台词不变（下面收起之后再点一下才推进）；底板边上也能点开
    const line = await page.locator("body").innerText();
    await advance(page);
    await expect(buttons).toHaveCount(1);
    const plate = (await bar.boundingBox())!;
    await page.mouse.click(plate.x + plate.width - 4, plate.y + plate.height / 2);
    await expect(auto).toBeVisible();
    expect(await page.locator("body").innerText()).toBe(line);

    // 鼠标移开，没有操作就自己收起
    await page.mouse.move(400, 200);
    await page.clock.runFor(4_000);
    await expect(auto).toBeVisible();
    await page.clock.runFor(1_500);
    await expect(buttons).toHaveCount(1);
    await advance(page);
    await settle(page);
    expect(await page.locator("body").innerText()).not.toBe(line);

    // Esc 打开设置：一并收起
    await toggle.click();
    await page.keyboard.press("Escape");
    await expect(page.getByRole("dialog")).toBeVisible();
    await expect(buttons).toHaveCount(1);
  });
}

#!/usr/bin/env node
// 导出 App 走查（Windows 导出验收用）：经 CDP（WebView2 的远程调试端口，或任意 Chromium）连上播放器，
// 从标题页按给定路线一路玩到结局与章节结算，沿途截图，并记下各页面与新功能是否出现。
//
// 用法:
//   node play-check.mjs --cdp http://127.0.0.1:9222 --out <截图目录>
//     [--url <先打开的地址>] [--character 康青萝] [--route "问阿兄,替阿兄隐瞒,交出崔六郎的借据"] [--minutes 12]
// 路线是选项文字的片段，按出现顺序逐个点；选择卡上没有路线里的选项时停下并报错。
// Windows 上启动 exe 前设 WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS=--remote-debugging-port=9222。
// 依赖 playwright-core（只用 connectOverCDP，不下载浏览器）。退出码：走到结局结算为 0，否则 1。
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { chromium } from "playwright-core";

const args = Object.fromEntries(
  process.argv.slice(2).reduce((acc, a, i, all) => (a.startsWith("--") ? [...acc, [a.slice(2), all[i + 1]]] : acc), []),
);
const out = args.out ?? "play-check";
const route = (args.route ?? "").split(",").map((s) => s.trim()).filter(Boolean);
const deadline = Date.now() + Number(args.minutes ?? 12) * 60_000;
mkdirSync(out, { recursive: true });

const report = { startedAt: new Date().toISOString(), checks: {}, steps: [], errors: [], console: [] };
const log = (step, detail) => {
  report.steps.push({ at: Math.round((Date.now() - Date.parse(report.startedAt)) / 1000), step, ...(detail ? { detail } : {}) });
  console.log(`[${report.steps.at(-1).at}s] ${step}${detail ? " " + JSON.stringify(detail) : ""}`);
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

let shotNo = 0;
async function shot(page, name) {
  const file = join(out, `${String(++shotNo).padStart(2, "0")}-${name}.png`);
  await page.screenshot({ path: file }).catch((e) => report.errors.push(`截图 ${name}: ${e.message}`));
}
/** 不给时限就只看当下（waitFor 的超时太短会在检查前就判超时） */
async function visible(locator, ms = 0) {
  if (!ms) return locator.first().isVisible().catch(() => false);
  try {
    await locator.first().waitFor({ state: "visible", timeout: ms });
    return true;
  } catch {
    return false;
  }
}
/** 正在播的视频（选择卡的待机画面用它判断） */
const playingVideos = (page) =>
  page.evaluate(() =>
    [...document.querySelectorAll("video")]
      .filter((v) => !v.paused && v.readyState >= 2)
      .map((v) => decodeURIComponent(v.currentSrc).split("/").pop()),
  );

/** 90 秒内连不上调试端口就报错（端口没开时不必干等到总时限） */
async function connect() {
  const endpoint = args.cdp ?? "http://127.0.0.1:9222";
  const until = Math.min(deadline, Date.now() + 90_000);
  for (;;) {
    try {
      const browser = await chromium.connectOverCDP(endpoint);
      for (let i = 0; i < 60; i++) {
        const page = browser.contexts().flatMap((c) => c.pages())[0];
        if (page) return { browser, page };
        await sleep(500);
      }
      throw new Error("连上了但没有页面");
    } catch (e) {
      if (Date.now() > until) throw e;
      await sleep(1000);
    }
  }
}

async function main() {
  const { browser, page } = await connect();
  page.on("console", (m) => m.type() === "error" && report.console.push(m.text().slice(0, 300)));
  page.on("pageerror", (e) => report.errors.push(`页面异常: ${e.message}`));
  if (args.url) await page.goto(args.url);
  await page.setViewportSize?.({ width: 1280, height: 720 }).catch(() => {});

  const start = page.getByRole("button", { name: /^(开始游戏|Start)$/ });
  if (!(await visible(start, 90_000))) throw new Error("90 秒内没有出现标题页");
  await sleep(1500);
  report.checks.titleButtons = (await page.getByRole("button").allInnerTexts()).map((s) => s.replace(/\s+/g, " ").trim()).filter(Boolean);
  report.checks.titleFont = await page.evaluate(() => getComputedStyle(document.querySelector("h1") ?? document.body).fontFamily);
  log("标题页", { buttons: report.checks.titleButtons });
  await shot(page, "title");

  await start.click();
  if (args.character) {
    const pick = page.getByRole("button", { name: new RegExp(esc(args.character)) });
    if (await visible(pick, 8000)) {
      await shot(page, "select");
      await pick.click();
      log("选角", args.character);
    }
  }
  const claim = page.getByRole("button", { name: /^(领取身份|Take this role)$/ });
  if (await visible(claim, 6000)) {
    report.checks.identityCard = true;
    await shot(page, "identity");
    await claim.click();
    log("身份题卡");
  }

  const chapter = page.locator("[data-hud-chapter]");
  if (await visible(chapter, 15_000)) report.checks.hudChapter = (await chapter.first().innerText()).replace(/\s+/g, " ");
  await sleep(2000);
  await shot(page, "game");
  log("进入游戏", { chapter: report.checks.hudChapter });

  const mark = page.locator("[data-codex-mark]");
  if (await visible(mark, 10_000)) {
    report.checks.codexMark = await mark.first().getAttribute("data-codex-mark");
    await mark.first().click();
    await sleep(800);
    await shot(page, "codex-card");
    await page.getByRole("button", { name: /^(关闭|Close)$/ }).first().click().catch(() => page.keyboard.press("Escape"));
    log("字幕高亮小卡", report.checks.codexMark);
  }
  const autoOff = page.locator('[aria-label^="自动播放：关"], [aria-label^="Auto-play: off"]');
  if (await visible(autoOff, 3000)) await autoOff.first().click();

  const intros = new Set();
  const toasts = new Set();
  const recaps = [];
  let next = 0;
  let ended = false;
  while (Date.now() < deadline) {
    if (await visible(page.locator("[data-end-continue], [data-ending-hint], [data-echoes]"))) {
      ended = true;
      break;
    }
    for (const el of await page.locator("[data-codex-intro]").all()) {
      const id = await el.getAttribute("data-codex-intro").catch(() => null);
      if (id && !intros.has(id)) {
        intros.add(id);
        await shot(page, `intro-${intros.size}`);
        log("出场卡或人名题卡", id);
      }
    }
    for (const el of await page.locator("[data-codex-toast]").all()) {
      const id = await el.getAttribute("data-codex-toast").catch(() => null);
      if (id && !toasts.has(id)) {
        toasts.add(id);
        log("收录提示", id);
      }
    }
    const recap = page.locator('[data-recap="next"]');
    if (await visible(recap)) {
      await sleep(1500);
      recaps.push({ quotes: await page.locator("[data-recap-quote]").count(), text: (await recap.first().innerText()).slice(0, 400) });
      await shot(page, `recap-${recaps.length}`);
      log("章节结算", { quotes: recaps.at(-1).quotes });
      await page.getByRole("button", { name: /^(下一章|Next chapter)$/ }).click();
      continue;
    }
    if (next < route.length) {
      const option = page.getByRole("button", { name: new RegExp(esc(route[next])) });
      if (await visible(option)) {
        await sleep(2500);
        const videos = await playingVideos(page);
        await shot(page, `choice-${next + 1}`);
        log("选择", { option: route[next], playingVideos: videos });
        (report.checks.choices ??= []).push({ option: route[next], playingVideos: videos });
        await option.first().click();
        next++;
        continue;
      }
    }
    await sleep(700);
  }
  report.checks.intros = [...intros];
  report.checks.toasts = [...toasts];
  report.checks.recaps = recaps;
  if (!ended) {
    await shot(page, "timeout");
    throw new Error(`没有走到结局（路线走到第 ${next} 步）`);
  }

  await sleep(2500);
  const hint = page.locator("[data-ending-hint]");
  report.checks.endingHint = (await visible(hint)) ? (await hint.first().innerText()).replace(/\s+/g, " ") : null;
  report.checks.endingButtons = (await page.getByRole("button").allInnerTexts()).map((s) => s.replace(/\s+/g, " ").trim()).filter(Boolean);
  await shot(page, "ending");
  log("结局页", { hint: report.checks.endingHint, buttons: report.checks.endingButtons });

  const listen = page.getByRole("button", { name: /^(聆听回响|Echoes)$/ });
  if (await visible(listen)) {
    await listen.click();
    await sleep(1500);
    report.checks.echoes = await page.locator("[data-echo-voice]").count();
    await shot(page, "echoes");
    log("回响", report.checks.echoes);
    await page.keyboard.press("Escape");
    await sleep(800);
  }

  await page.locator("[data-end-continue]").first().click();
  const endRecap = page.locator('[data-recap="ending"]');
  if (await visible(endRecap, 10_000)) {
    await sleep(1500);
    report.checks.endingRecap = { quotes: await page.locator("[data-recap-quote]").count(), text: (await endRecap.first().innerText()).slice(0, 400) };
    await shot(page, "recap-ending");
    log("结局后的本章结算", { quotes: report.checks.endingRecap.quotes });
    const gallery = page.getByRole("button", { name: /^(剧情回廊|Story Gallery)$/ });
    if (await visible(gallery)) {
      await gallery.first().click();
      await sleep(2000);
      const panorama = page.locator("[data-panorama]");
      report.checks.galleryPanorama = (await panorama.count()) ? await panorama.first().getAttribute("style") : null;
      await shot(page, "gallery");
      log("剧情回廊", { panorama: report.checks.galleryPanorama?.slice(0, 160) });
    }
  }

  const media = await page.evaluate(() =>
    [...document.querySelectorAll("video, audio")].map((m) => ({ src: decodeURIComponent(m.currentSrc).split("/").pop(), error: m.error?.code ?? null })),
  );
  report.checks.mediaErrors = media.filter((m) => m.error);
  await browser.close().catch(() => {});
  return true;
}

let ok = false;
try {
  ok = await main();
} catch (e) {
  report.errors.push(e.message);
  console.error(e);
}
report.finishedAt = new Date().toISOString();
report.ok = ok;
writeFileSync(join(out, "report.json"), JSON.stringify(report, null, 2));
process.exit(ok ? 0 : 1);

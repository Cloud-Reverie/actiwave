#!/usr/bin/env node
/**
 * 通用壳盖章(P-94):导出 App 里的播放器是发布 Shell Release 时编译进壳的,
 * 播放器相关改动如果没跟着发新壳,导出的 App 会悄悄停在旧功能上。
 *
 * 指纹 = 壳前端构建产物(apps/shell/dist,已含 runtime-core / runtime-react / theme 等被打进去的代码)
 *      + 壳原生代码(src-tauri/src、capabilities、安卓工程里进了仓库的文件)。只看真正进壳的东西,没打进壳的包改动不算。
 * 盖章记录在 apps/shell/shell-stamp.json:{ version, fingerprint }。
 *
 *   node apps/shell/scripts/shell-stamp.mjs check            CI 用:指纹或版本对不上就失败
 *   node apps/shell/scripts/shell-stamp.mjs stamp            升过版本号后写入新章
 *   node apps/shell/scripts/shell-stamp.mjs stamp --same-version
 *                                                            确认改动对玩家无影响时,不升版本只更新指纹
 * 两个命令都要先构建壳前端(pnpm build 或 pnpm --filter @actiwave/shell build)。顺序是先升版本号、再构建、再盖章:
 * 版本号会编进壳前端产物,先构建后升版本盖的章在 CI 上对不上;stamp 发现产物里没有当前版本时直接拒绝。
 *
 * 两个命令还会检查壳前端产物里没有服务端的表定义与 drizzle 运行时(P-115):契约运行时只该从 @actiwave/db/enums 取值,
 * 表定义一旦经 @actiwave/api 打进来,导出 App 就带着服务端表结构,只改服务端的表也会让指纹变化。
 */
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";

const shellDir = join(dirname(fileURLToPath(import.meta.url)), "..");
const stampPath = join(shellDir, "shell-stamp.json");
const dbSrcDir = join(shellDir, "..", "..", "packages", "db", "src");
const SOURCES = ["dist", "src-tauri/src", "src-tauri/capabilities"];
const ANDROID = "src-tauri/gen/android";

/** 安卓工程的目录里混着编译产物,只算进仓库(或准备进仓库)的文件 */
function androidFiles() {
  return execFileSync("git", ["ls-files", "-z", "--cached", "--others", "--exclude-standard", ANDROID], { cwd: shellDir, encoding: "utf8" })
    .split("\0")
    .filter((f) => f && existsSync(join(shellDir, f)));
}

function listFiles(dir) {
  if (!existsSync(dir)) return [];
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    return statSync(path).isDirectory() ? listFiles(path) : [path];
  });
}

function fingerprint() {
  if (!existsSync(join(shellDir, "dist", "index.html"))) {
    throw new Error("找不到 apps/shell/dist:先运行 pnpm build(或 pnpm --filter @actiwave/shell build)");
  }
  const hash = createHash("sha256");
  const files = SOURCES.flatMap((s) => listFiles(join(shellDir, s)))
    .map((f) => relative(shellDir, f).split("\\").join("/"))
    .concat(androidFiles())
    .sort();
  for (const file of files) {
    hash.update(file + "\0");
    hash.update(readFileSync(join(shellDir, file)));
    hash.update("\0");
  }
  return hash.digest("hex");
}

function versions() {
  const conf = JSON.parse(readFileSync(join(shellDir, "src-tauri", "tauri.conf.json"), "utf8")).version;
  const cargo = /^version\s*=\s*"([^"]+)"/m.exec(readFileSync(join(shellDir, "src-tauri", "Cargo.toml"), "utf8"))?.[1];
  return { conf, cargo };
}

function readStamp() {
  return existsSync(stampPath) ? JSON.parse(readFileSync(stampPath, "utf8")) : null;
}

/**
 * 表名取自 packages/db/src 里的 pgTable("…") 声明;产物里出现带引号的表名或 drizzle 的表标记即判为泄漏(P-115)。
 * 只认带下划线的表名:users、roles 这种单个词在前端代码里常作查询键或字段名(网页端实测有 ["admin","users"]),
 * 会误报;真把表定义打进来时 drizzle 的表标记一定在,由它兜底。
 */
const DRIZZLE_MARKERS = ["drizzle:IsDrizzleTable", "drizzle:Name", "drizzle:Columns"];

function tableNames() {
  const names = listFiles(dbSrcDir)
    .filter((f) => f.endsWith(".ts"))
    .flatMap((f) => [...readFileSync(f, "utf8").matchAll(/pgTable\(\s*["'`]([a-z0-9_]+)["'`]/g)].map((m) => m[1]));
  if (!names.length) throw new Error(`在 ${dbSrcDir} 里找不到 pgTable 表定义:表定义挪了位置,要同步改 shell-stamp.mjs 的泄漏检查`);
  return [...new Set(names)].filter((n) => n.includes("_"));
}

function serverCodeLeaks() {
  const tables = tableNames();
  const hits = new Set();
  for (const file of listFiles(join(shellDir, "dist")).filter((f) => f.endsWith(".js"))) {
    const code = readFileSync(file, "utf8");
    for (const t of tables) if (code.includes(`"${t}"`) || code.includes(`'${t}'`) || code.includes(`\`${t}\``)) hits.add(`表 ${t}`);
    for (const m of DRIZZLE_MARKERS) if (code.includes(m)) hits.add(`drizzle 运行时(${m})`);
  }
  return [...hits];
}

const LEAK_HOW_TO =
  "契约会打进壳:运行时只能从 @actiwave/db/enums 取枚举值,表定义只能 import type;要从表派生的列写进 packages/api/src/derive/table-views.ts," +
  "再运行 pnpm --filter @actiwave/api test -u 生成 table-views.gen.ts。也检查壳和播放器包有没有直接引 @actiwave/db 包根。(P-115)";

function leakProblem() {
  const leaks = serverCodeLeaks();
  if (!leaks.length) return null;
  const shown = leaks.slice(0, 8).join("、") + (leaks.length > 8 ? ` 等 ${leaks.length} 项` : "");
  return `壳前端产物里带着服务端的表定义或 drizzle 运行时:${shown}`;
}

const HOW_TO =
  "处理办法:把 apps/shell/src-tauri 下 tauri.conf.json、Cargo.toml、Cargo.lock 的版本号一起提升,运行 pnpm shell:stamp 并提交;" +
  "推送后在 Actions 运行 Shell Release,再部署并重新导出已导出的作品。确认改动对玩家没有影响时,可改用 pnpm shell:stamp --same-version。(P-94)";

function check() {
  const { conf, cargo } = versions();
  const stamp = readStamp();
  const problems = [];
  if (conf !== cargo) problems.push(`tauri.conf.json 版本 ${conf} 与 Cargo.toml 版本 ${cargo} 不一致`);
  if (!stamp) problems.push("缺少 apps/shell/shell-stamp.json");
  else {
    if (stamp.version !== conf) problems.push(`壳版本是 ${conf},盖章记录还是 ${stamp.version}`);
    if (stamp.fingerprint !== fingerprint()) problems.push("进壳的代码(播放器构建产物或原生代码)变了,盖章记录没有更新");
  }
  const leak = leakProblem();
  if (leak) problems.push(leak);
  if (problems.length) {
    console.error(`通用壳检查失败:\n- ${problems.join("\n- ")}\n${leak ? LEAK_HOW_TO + "\n" : ""}${problems.length > (leak ? 1 : 0) ? HOW_TO : ""}`);
    process.exit(1);
  }
  console.log(`通用壳检查通过:${conf}`);
}

/** 壳前端把 tauri.conf.json 的版本编进产物(vite define __APP_VERSION__):先构建、后升版本时 dist 里还是旧版本 */
function distHasVersion(version) {
  return listFiles(join(shellDir, "dist")).some((f) => f.endsWith(".js") && readFileSync(f, "utf8").includes(version));
}

function stamp(sameVersion) {
  const { conf, cargo } = versions();
  if (conf !== cargo) throw new Error(`tauri.conf.json 版本 ${conf} 与 Cargo.toml 版本 ${cargo} 不一致`);
  if (!distHasVersion(conf)) {
    console.error(`apps/shell/dist 里没有版本 ${conf}:产物是升版本之前构建的,盖出来的章在 CI 上对不上。先重新构建壳前端(pnpm --filter @actiwave/shell build)再盖章。`);
    process.exit(1);
  }
  const leak = leakProblem();
  if (leak) {
    console.error(`${leak}\n这样的产物不该盖章。${LEAK_HOW_TO}`);
    process.exit(1);
  }
  const old = readStamp();
  const fp = fingerprint();
  if (old && old.version === conf && old.fingerprint === fp) {
    console.log(`盖章无变化:${conf}`);
    return;
  }
  if (old && old.version === conf && !sameVersion) {
    console.error(`进壳的代码变了,但壳版本仍是 ${conf}。\n${HOW_TO}`);
    process.exit(1);
  }
  writeFileSync(stampPath, JSON.stringify({ version: conf, fingerprint: fp }, null, 2) + "\n");
  console.log(`已盖章:${conf} ${fp.slice(0, 12)}`);
}

const [command, flag] = process.argv.slice(2);
if (command === "check") check();
else if (command === "stamp") stamp(flag === "--same-version");
else {
  console.error("用法:shell-stamp.mjs check | stamp [--same-version]");
  process.exit(2);
}

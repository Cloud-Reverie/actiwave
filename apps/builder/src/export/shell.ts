import { existsSync, readFileSync } from "node:fs";
import { mkdir, mkdtemp, readdir, rename, rm, writeFile } from "node:fs/promises";
import { homedir, tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import type { ExportTarget } from "@actiwave/api";
import { run } from "../jobs/shared";

/**
 * 通用壳(ADR-047;安卓 ADR-099):由 .github/workflows/shell-release.yml 构建并发布为 GitHub Release
 * `shell-v<版本>`,builder 按版本下载、缓存,每部作品只做注入不再编译。
 *
 * 环境变量:
 *   SHELL_VERSION        壳版本;缺省读本仓 apps/shell/src-tauri/tauri.conf.json
 *   SHELL_RELEASE_REPO   发布所在仓库,缺省 Cloud-Reverie/actiwave(经 gh CLI 下载,需已登录)
 *   SHELL_CACHE_DIR      缓存目录,缺省 ~/.cache/actiwave-shell
 *   SHELL_BUNDLED_DIR    镜像内置的壳目录(<目录>/<target>/<入口>),容器部署时由镜像构建写入,优先使用
 *   SHELL_MACOS_APP / SHELL_WINDOWS_EXE / SHELL_ANDROID_APK  直接指定本地壳(开发调试用,跳过下载)
 */

export type DesktopTarget = Exclude<ExportTarget, "android-app">;

/** 发布包文件名;zip 要解开,APK 原样用 */
const ASSETS: Record<ExportTarget, string> = {
  "macos-app": "actiwave-shell-macos-universal.zip",
  "windows-app": "actiwave-shell-windows-x64.zip",
  "android-app": "actiwave-shell-android.apk",
};
/** 壳的入口:Mac 为 .app 目录,Windows 为 exe,安卓为未签名的 APK */
const SHELL_ENTRY: Record<ExportTarget, string> = {
  "macos-app": "ActiWave Player.app",
  "windows-app": "actiwave-player.exe",
  "android-app": "actiwave-shell-android.apk",
};
const OVERRIDES: Record<ExportTarget, string> = {
  "macos-app": "SHELL_MACOS_APP",
  "windows-app": "SHELL_WINDOWS_EXE",
  "android-app": "SHELL_ANDROID_APK",
};

function repoShellConfig(): string | null {
  let dir = dirname(fileURLToPath(import.meta.url));
  for (;;) {
    const candidate = join(dir, "apps", "shell", "src-tauri", "tauri.conf.json");
    if (existsSync(candidate)) return candidate;
    const parent = dirname(dir);
    if (parent === dir) return null;
    dir = parent;
  }
}

export function shellVersion(): string {
  if (process.env.SHELL_VERSION) return process.env.SHELL_VERSION;
  const conf = repoShellConfig();
  if (!conf) throw new Error("无法确定通用壳版本:请设置 SHELL_VERSION");
  return (JSON.parse(readFileSync(conf, "utf8")) as { version: string }).version;
}

/** 返回壳入口的本地路径,必要时下载并缓存 */
export async function resolveShell(target: ExportTarget): Promise<string> {
  const override = process.env[OVERRIDES[target]];
  if (override) {
    if (!existsSync(override)) throw new Error(`指定的本地通用壳不存在:${override}`);
    return override;
  }
  const bundled = process.env.SHELL_BUNDLED_DIR;
  if (bundled) {
    const entry = join(bundled, target, SHELL_ENTRY[target]);
    if (!existsSync(entry)) throw new Error(`镜像内置的通用壳缺失:${entry}`);
    return entry;
  }
  const version = shellVersion();
  const cacheRoot = process.env.SHELL_CACHE_DIR ?? join(homedir(), ".cache", "actiwave-shell");
  const dir = join(cacheRoot, version, target);
  const entry = join(dir, SHELL_ENTRY[target]);
  if (existsSync(join(dir, ".complete")) && existsSync(entry)) return entry;

  const repo = process.env.SHELL_RELEASE_REPO ?? "Cloud-Reverie/actiwave";
  const asset = ASSETS[target];
  await mkdir(cacheRoot, { recursive: true });
  const work = await mkdtemp(join(tmpdir(), "aw-shell-"));
  try {
    await run("gh", ["release", "download", `shell-v${version}`, "-R", repo, "-p", asset, "-D", work], work);
    const unpacked = join(work, "unpacked");
    await mkdir(unpacked);
    // unzip 在 macOS 与 Linux 上都有;Tauri 的 .app 不含符号链接
    if (asset.endsWith(".zip")) await run("unzip", ["-q", join(work, asset), "-d", unpacked], work);
    else await rename(join(work, asset), join(unpacked, SHELL_ENTRY[target]));
    if (!(await readdir(unpacked)).includes(SHELL_ENTRY[target])) {
      throw new Error(`通用壳压缩包内缺少 ${SHELL_ENTRY[target]}(${asset})`);
    }
    await rm(dir, { recursive: true, force: true });
    await mkdir(dirname(dir), { recursive: true });
    await rename(unpacked, dir);
    await writeFile(join(dir, ".complete"), `${repo} shell-v${version} ${asset}\n`);
    return entry;
  } finally {
    await rm(work, { recursive: true, force: true }).catch(() => undefined);
  }
}

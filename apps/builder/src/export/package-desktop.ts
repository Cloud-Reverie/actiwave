import { cp, mkdir } from "node:fs/promises";
import { join } from "node:path";
import { run, zipDirectory } from "../jobs/shared";
import { resolveShell, type DesktopTarget } from "./shell";

/**
 * 电脑端单作品出包(ADR-047):通用壳 + 注入 content/,不重新编译。
 *   macOS:复制 .app → Resources/content → 改 Info.plist 名称与标识 → ad-hoc 重签 → ditto 打 zip
 *   Windows:<作品名>/<作品名>.exe + content/(便携目录,Steam depot 亦为此形态)→ zip
 * 运行在 macOS 构建机(codesign / plutil / ditto)。
 */

/** 文件系统安全的作品名(去掉路径与保留字符),空则回退 */
export function safeName(title: string): string {
  const name = title.replace(/[\\/:*?"<>|\u0000-\u001f]/g, "").replace(/\s+/g, " ").trim().slice(0, 60);
  return name || "ActiWave";
}

/** 每部作品独立的 Bundle ID(只用 projectId 的字母数字) */
export function bundleIdOf(projectId: string): string {
  return `ai.actiwave.work.${projectId.replace(/[^a-zA-Z0-9]/g, "").toLowerCase()}`;
}

export async function packageDesktop(
  target: DesktopTarget,
  input: { contentDir: string; title: string; projectId: string; workdir: string; zipPath: string },
): Promise<void> {
  const shell = await resolveShell(target);
  const name = safeName(input.title);
  if (target === "macos-app") {
    const appName = `${name}.app`;
    const appDir = join(input.workdir, appName);
    await run("ditto", [shell, appDir], input.workdir);
    await cp(input.contentDir, join(appDir, "Contents", "Resources", "content"), { recursive: true });
    const plist = join(appDir, "Contents", "Info.plist");
    for (const [key, value] of [
      ["CFBundleName", name],
      ["CFBundleDisplayName", name],
      ["CFBundleIdentifier", bundleIdOf(input.projectId)],
    ] as const) {
      await run("plutil", ["-replace", key, "-string", value, plist], input.workdir);
    }
    // 注入内容后重签(ad-hoc;公证签名接入 Developer ID 后替换)
    await run("codesign", ["--force", "--deep", "--sign", "-", appDir], input.workdir);
    await run("ditto", ["-c", "-k", "--keepParent", appDir, input.zipPath], input.workdir);
    return;
  }
  const dir = join(input.workdir, "pkg", name);
  await mkdir(dir, { recursive: true });
  await cp(shell, join(dir, `${name}.exe`));
  await cp(input.contentDir, join(dir, "content"), { recursive: true });
  await zipDirectory(dir, name, input.zipPath);
}

/** 产物存储键后缀:Mac 保持 .app.zip(与旧链接一致),Windows 为 .windows.zip */
export function artifactSuffix(target: DesktopTarget): string {
  return target === "macos-app" ? ".app.zip" : ".windows.zip";
}

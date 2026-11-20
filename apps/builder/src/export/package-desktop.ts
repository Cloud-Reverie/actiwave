import { cp, mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import plist from "plist";
import { run, zipDirectory } from "../jobs/shared";
import { resolveShell, type DesktopTarget } from "./shell";

/**
 * 电脑端单作品出包(ADR-047 / ADR-048):通用壳 + 注入 content/,不重新编译,Linux 与 macOS 上都能跑。
 *   macOS:复制 .app → Resources/content → 改 Info.plist 名称与标识 → rcodesign 临时签名 → zip
 *   Windows:<作品名>/<作品名>.exe + content/(便携目录,Steam depot 亦为此形态)→ zip
 * Apple 芯片要求可执行文件至少有临时签名;注入内容会改变资源摘要,所以必须在注入后重签。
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

/** 改写 Info.plist 中的名称与标识(纯 JS,不依赖 macOS 的 plutil) */
export async function rewriteInfoPlist(path: string, values: Record<string, string>): Promise<void> {
  const data = plist.parse(await readFile(path, "utf8")) as Record<string, unknown>;
  Object.assign(data, values);
  await writeFile(path, plist.build(data as plist.PlistObject));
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
    await cp(shell, appDir, { recursive: true, verbatimSymlinks: true });
    await cp(input.contentDir, join(appDir, "Contents", "Resources", "content"), { recursive: true });
    await rewriteInfoPlist(join(appDir, "Contents", "Info.plist"), {
      CFBundleName: name,
      CFBundleDisplayName: name,
      CFBundleIdentifier: bundleIdOf(input.projectId),
    });
    // 临时签名(ad-hoc);接入 Developer ID 后改为带证书签名 + 公证
    await run(process.env.RCODESIGN_BIN ?? "rcodesign", ["sign", appDir], input.workdir);
    await zipDirectory(appDir, appName, input.zipPath);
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

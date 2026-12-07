import { cp, mkdir, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import plist from "plist";
import * as ResEdit from "resedit";
import { run, zipDirectory } from "../jobs/shared";
import { macSignCommands, macSigningFromEnv } from "./mac-signing";
import { resolveShell, type DesktopTarget } from "./shell";

/**
 * 电脑端单作品出包(ADR-047 / ADR-048):通用壳 + 注入 content/,不重新编译,Linux 与 macOS 上都能跑。
 *   macOS:复制 .app → Resources/content → 改 Info.plist 名称与标识 → rcodesign 签名(配了 Developer ID 则签名 + 公证 + 装订,否则 ad-hoc)→ zip
 *   Windows:<作品名>/<作品名>.exe(改写版本信息里的名称)+ content/(便携目录,Steam depot 亦为此形态)→ zip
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

/**
 * 删掉 macOS 打包时混进来的 AppleDouble 文件(._xxx)。通用壳压缩包里带着它们,
 * 会被当成资源封进签名,rcodesign 对其告警,公证也可能因此被拒。返回删除的个数。
 */
export async function removeAppleDouble(dir: string): Promise<number> {
  let removed = 0;
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (entry.name.startsWith("._")) {
      await rm(path, { recursive: true, force: true });
      removed++;
    } else if (entry.isDirectory()) {
      removed += await removeAppleDouble(path);
    }
  }
  return removed;
}

/** 改写 Info.plist 中的名称与标识(纯 JS,不依赖 macOS 的 plutil) */
export async function rewriteInfoPlist(path: string, values: Record<string, string>): Promise<void> {
  const data = plist.parse(await readFile(path, "utf8")) as Record<string, unknown>;
  Object.assign(data, values);
  await writeFile(path, plist.build(data as plist.PlistObject));
}

/**
 * 改写 Windows exe 的版本信息资源(纯 JS,Linux 上即可跑,不需要 rcedit/wine)。
 * 任务管理器、任务栏分组、文件属性、防火墙与「打开方式」显示的是 FileDescription / ProductName,
 * 不改的话每部作品都叫 "ActiWave Player"。通用壳未签名,改资源不破坏签名;接入代码签名后须在改写之后再签。
 */
export async function rewriteExeVersionInfo(path: string, name: string): Promise<void> {
  const exe = ResEdit.NtExecutable.from(await readFile(path));
  const res = ResEdit.NtExecutableResource.from(exe);
  const infos = ResEdit.Resource.VersionInfo.fromEntries(res.entries);
  if (infos.length === 0) throw new Error("通用壳 exe 缺少版本信息资源");
  for (const info of infos) {
    const langs = info.getAllLanguagesForStringValues();
    for (const lang of langs) {
      info.setStringValues(lang, {
        FileDescription: name,
        ProductName: name,
        InternalName: name,
        OriginalFilename: `${name}.exe`,
      });
    }
    info.outputToResourceEntries(res.entries);
  }
  res.outputResource(exe);
  await writeFile(path, Buffer.from(exe.generate()));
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
    await removeAppleDouble(appDir);
    await cp(input.contentDir, join(appDir, "Contents", "Resources", "content"), { recursive: true });
    await rewriteInfoPlist(join(appDir, "Contents", "Info.plist"), {
      CFBundleName: name,
      CFBundleDisplayName: name,
      CFBundleIdentifier: bundleIdOf(input.projectId),
    });
    // 签名方式见 mac-signing.ts(ADR-069):默认 ad-hoc;配齐 Developer ID 后签名 + 公证 + 装订票据,再打 zip
    for (const args of macSignCommands(macSigningFromEnv(), appDir)) {
      await run(process.env.RCODESIGN_BIN ?? "rcodesign", args, input.workdir);
    }
    await zipDirectory(appDir, appName, input.zipPath);
    return;
  }
  const dir = join(input.workdir, "pkg", name);
  await mkdir(dir, { recursive: true });
  const exePath = join(dir, `${name}.exe`);
  await cp(shell, exePath);
  await rewriteExeVersionInfo(exePath, name);
  await cp(input.contentDir, join(dir, "content"), { recursive: true });
  await zipDirectory(dir, name, input.zipPath);
}

/** 产物存储键后缀:Mac 保持 .app.zip(与旧链接一致),Windows 为 .windows.zip */
export function artifactSuffix(target: DesktopTarget): string {
  return target === "macos-app" ? ".app.zip" : ".windows.zip";
}

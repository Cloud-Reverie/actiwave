import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import * as ResEdit from "resedit";
import { afterEach, describe, expect, it } from "vitest";
import { removeAppleDouble, rewriteExeVersionInfo, safeName } from "./package-desktop";

/** 造一个带版本信息的最小 PE,模拟通用壳 exe */
function fakeShellExe(): Buffer {
  const exe = ResEdit.NtExecutable.createEmpty(false, false);
  const res = ResEdit.NtExecutableResource.from(exe);
  const info = ResEdit.Resource.VersionInfo.createEmpty();
  info.setFileVersion(0, 3, 20, 0, 1033);
  info.setStringValues(
    { lang: 1033, codepage: 1200 },
    { CompanyName: "actiwave", FileDescription: "ActiWave Player", ProductName: "ActiWave Player", FileVersion: "0.3.20" },
  );
  info.outputToResourceEntries(res.entries);
  res.outputResource(exe);
  return Buffer.from(exe.generate());
}

function readStrings(buf: Buffer): Record<string, string> {
  const exe = ResEdit.NtExecutable.from(buf);
  const [info] = ResEdit.Resource.VersionInfo.fromEntries(ResEdit.NtExecutableResource.from(exe).entries);
  return info!.getStringValues(info!.getAllLanguagesForStringValues()[0]!);
}

describe("rewriteExeVersionInfo", () => {
  let dir: string | undefined;
  afterEach(async () => {
    if (dir) await rm(dir, { recursive: true, force: true });
  });

  it("把版本信息里的名称换成作品名,保留公司与版本", async () => {
    dir = await mkdtemp(join(tmpdir(), "aw-pe-"));
    const path = join(dir, "x.exe");
    await writeFile(path, fakeShellExe());
    const name = safeName("雨停之前: 第二季");
    await rewriteExeVersionInfo(path, name);
    const s = readStrings(await readFile(path));
    expect(s.FileDescription).toBe("雨停之前 第二季");
    expect(s.ProductName).toBe("雨停之前 第二季");
    expect(s.OriginalFilename).toBe("雨停之前 第二季.exe");
    expect(s.CompanyName).toBe("actiwave");
    expect(s.FileVersion).toBe("0.3.20");
  });

  it("没有版本信息的 exe 直接报错", async () => {
    dir = await mkdtemp(join(tmpdir(), "aw-pe-"));
    const path = join(dir, "x.exe");
    await writeFile(path, Buffer.from(ResEdit.NtExecutable.createEmpty(false, false).generate()));
    await expect(rewriteExeVersionInfo(path, "x")).rejects.toThrow("版本信息");
  });
});

describe("removeAppleDouble", () => {
  let dir: string | undefined;
  afterEach(async () => {
    if (dir) await rm(dir, { recursive: true, force: true });
  });

  it("递归删掉 ._ 开头的文件,保留正常文件", async () => {
    dir = await mkdtemp(join(tmpdir(), "aw-ad-"));
    const app = join(dir, "X.app");
    await mkdir(join(app, "Contents", "MacOS"), { recursive: true });
    await writeFile(join(app, "._Contents"), "x");
    await writeFile(join(app, "Contents", "._Info.plist"), "x");
    await writeFile(join(app, "Contents", "Info.plist"), "<plist/>");
    await writeFile(join(app, "Contents", "MacOS", "._player"), "x");
    await writeFile(join(app, "Contents", "MacOS", "player"), "bin");
    expect(await removeAppleDouble(app)).toBe(3);
    expect((await readdir(join(app, "Contents"))).sort()).toEqual(["Info.plist", "MacOS"]);
    expect(await readdir(join(app, "Contents", "MacOS"))).toEqual(["player"]);
  });
});

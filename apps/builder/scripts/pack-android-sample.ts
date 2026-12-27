/** 用安卓通用壳出一个样品包,给 check-android-shell.sh 验。用法:tsx scripts/pack-android-sample.ts <通用壳 APK> <输出 APK> */
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { packageAndroid } from "../src/export/android/package-android";

const [shell, out] = process.argv.slice(2);
if (!shell || !out) throw new Error("用法:tsx scripts/pack-android-sample.ts <通用壳 APK> <输出 APK>");
const PIXEL = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64");

const contentDir = await mkdtemp(join(tmpdir(), "aw-sample-"));
try {
  await mkdir(join(contentDir, "data/图"), { recursive: true });
  await writeFile(join(contentDir, "manifest.json"), "{}");
  await writeFile(join(contentDir, "data/图/一.png"), PIXEL);
  await packageAndroid(
    shell,
    { contentDir, title: "样品 & <测试>", projectId: "00000000-0000-4000-8000-00000000000a", version: 7, icon: { layer: PIXEL, square: PIXEL } },
    out,
  );
} finally {
  await rm(contentDir, { recursive: true, force: true });
}

import type { ExportTarget } from "@actiwave/api";
import { workIcon } from "./android/icon";
import { packageAndroid } from "./android/package-android";
import { packageDesktop } from "./package-desktop";
import { resolveShell } from "./shell";

/** 出包的统一入口:通用壳 + 作品内容 → outPath 上的一个产物(后缀见 EXPORT_ARTIFACT_SUFFIX) */
export async function packageApp(
  target: ExportTarget,
  input: { contentDir: string; bundle: Record<string, unknown>; title: string; projectId: string; version: number; workdir: string; outPath: string },
): Promise<void> {
  if (target !== "android-app") return packageDesktop(target, input);
  await packageAndroid(await resolveShell(target), { ...input, icon: await workIcon(input.bundle) }, input.outPath);
}

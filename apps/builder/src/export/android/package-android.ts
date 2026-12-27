import { readFile, readdir } from "node:fs/promises";
import { join, relative } from "node:path";
import { inflateRawSync } from "node:zlib";
import { ATTR, BinaryXml, TYPE_REFERENCE } from "./axml";
import { androidSigningKeyFromEnv, signApk } from "./sign";
import { ZipWriter, readZip } from "./zip";

/**
 * 安卓单作品出包(ADR-099):通用壳 APK + 注入作品内容,不重新编译,纯 JS,Linux 上就能跑。
 *   换清单里的包名、名字、版本号、图标、屏幕方向 → 内容放进 assets/content/(不压缩,壳直接从安装包里读)
 *   → 封面做的图标换掉占位图 → 写成对齐的 zip → 签名。
 */

/** 通用壳编译时的包名(tauri.conf.json 的 identifier) */
const SHELL_PACKAGE = "ai.actiwave.player";
/** 清单里指着作品图标资源的 meta-data;壳平时用凌波图标,出包时 application 的图标改指它 */
const ICON_META = "ai.actiwave.work_icon";
/** 作品图标的占位图(res 下的文件名):自适应图标的底图、安卓 7 用的方图 */
export const ICON_FILES = { layer: "work_icon_layer.png", square: "work_icon.png" } as const;
/** ActivityInfo.SCREEN_ORIENTATION_SENSOR_LANDSCAPE:横屏,左右都行 */
const SENSOR_LANDSCAPE = 6;

export interface WorkIcon {
  /** 自适应图标的整张底图,PNG;四周约六分之一平时被桌面裁掉 */
  layer: Buffer;
  /** 方图,PNG */
  square: Buffer;
}

export interface AndroidWork {
  contentDir: string;
  title: string;
  projectId: string;
  /** 发布版本号,同时是安卓的 versionCode:只能装比现在新的,或同一版 */
  version: number;
  /** 作品没有封面时为 null,用凌波图标 */
  icon: WorkIcon | null;
}

/** 每部作品独立的包名。安卓要求每一段都以字母开头,作品 id 可能以数字开头,前面加 w */
export function androidPackageOf(projectId: string): string {
  return `ai.actiwave.work.w${projectId.replace(/[^a-zA-Z0-9]/g, "").toLowerCase()}`;
}

/** 改清单:返回改好的二进制 XML */
export function rewriteManifest(source: Buffer, work: { packageName: string; title: string; version: number; hasIcon: boolean }): Buffer {
  const xml = new BinaryXml(source);
  const must = <T>(value: T | undefined, what: string): T => {
    if (value === undefined) throw new Error(`通用壳的安卓清单里找不到 ${what},壳和 builder 的版本对不上`);
    return value;
  };
  const manifest = must(xml.find("manifest")[0], "manifest");
  const application = must(xml.find("application")[0], "application");
  const activity = must(xml.find("activity").find((a) => a.attr(ATTR.screenOrientation)), "主界面");

  const pkg = must(manifest.attr("package"), "包名");
  if (pkg.text !== SHELL_PACKAGE) throw new Error(`通用壳的包名是 ${pkg.text},应为 ${SHELL_PACKAGE}`);
  pkg.setString(work.packageName);
  must(manifest.attr(ATTR.versionCode), "versionCode").setInt(work.version);
  must(manifest.attr(ATTR.versionName), "versionName").setString(String(work.version));
  must(application.attr(ATTR.label), "应用名").setString(work.title);
  activity.attr(ATTR.label)?.setString(work.title);
  must(activity.attr(ATTR.screenOrientation), "屏幕方向").setInt(SENSOR_LANDSCAPE);

  // 带着包名的权限和内容提供者在手机上必须唯一:不跟着改,装第二部作品会因为重名被系统拒绝。
  // 类名(activity、provider 的 name)是编译时定的,不能动
  for (const element of xml.elements) {
    const own = element.name === "permission" || element.name === "uses-permission" ? [ATTR.name, ATTR.authorities] : [ATTR.authorities];
    for (const id of own) {
      const attr = element.attr(id);
      if (attr?.text?.includes(SHELL_PACKAGE)) attr.setString(attr.text.split(SHELL_PACKAGE).join(work.packageName));
    }
  }

  const iconRef = must(xml.find("meta-data").find((m) => m.attr(ATTR.name)?.text === ICON_META)?.attr(ATTR.resource), "作品图标");
  if (iconRef.type !== TYPE_REFERENCE) throw new Error("通用壳的作品图标不是资源引用");
  if (work.hasIcon) must(application.attr(ATTR.icon), "图标").setReference(iconRef.data);
  return xml.toBuffer();
}

export async function packageAndroid(shellApk: string, work: AndroidWork, outPath: string): Promise<void> {
  // 先读密钥:没配好就别白打一遍包
  const key = await androidSigningKeyFromEnv();
  const shell = await readFile(shellApk);
  const entries = readZip(shell);
  const manifest = entries.find((e) => e.name === "AndroidManifest.xml");
  if (!manifest) throw new Error("通用壳 APK 里没有 AndroidManifest.xml");
  const raw = shell.subarray(manifest.dataOffset, manifest.dataOffset + manifest.compressedSize);
  const rewritten = rewriteManifest(manifest.method === 0 ? raw : inflateRawSync(raw), {
    packageName: androidPackageOf(work.projectId),
    title: work.title,
    version: work.version,
    hasIcon: work.icon !== null,
  });

  const icons = new Map<string, Buffer>();
  if (work.icon) {
    for (const [kind, name] of Object.entries(ICON_FILES)) {
      const entry = entries.find((e) => e.name.startsWith("res/") && e.name.endsWith(`/${name}`));
      if (!entry) throw new Error(`通用壳 APK 里没有作品图标的占位图 ${name}`);
      icons.set(entry.name, work.icon[kind as keyof WorkIcon]);
    }
  }

  const zip = await ZipWriter.create(outPath);
  try {
    for (const entry of entries) {
      if (entry === manifest) await zip.addBuffer(entry.name, rewritten);
      else if (icons.has(entry.name)) await zip.addBuffer(entry.name, icons.get(entry.name)!);
      // 壳是未签名包;万一带着旧签名文件也不能照搬
      else if (!/^META-INF\/[^/]+\.(SF|RSA|DSA|EC|MF)$/i.test(entry.name)) await zip.copy(entry, shell);
    }
    for (const file of (await readdir(work.contentDir, { recursive: true, withFileTypes: true })).filter((f) => f.isFile())) {
      const path = join(file.parentPath, file.name);
      await zip.addFile(`assets/content/${relative(work.contentDir, path).split("\\").join("/")}`, path);
    }
    await zip.finish();
  } catch (error) {
    await zip.abort();
    throw error;
  }
  await signApk(outPath, key);
}

/**
 * 发布时的播放器网页字体(A3b):纹样包声明了正文字体(OrnamentPack.playerFont)时,
 * 按作品文字(发布包里的全部文本)+ 播放器界面文案(中英)+ ASCII 生成 WOFF2 子集,
 * 作为发布版本的文件存进对象存储(内容寻址,同样的文字只存一份),写进 bundle.fonts 与发布文件清单。
 * 源字体不在时(本地没下载、镜像缺文件)跳过并记日志,作品用主题的系统字体栈,发布不受影响。
 */
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { Logger } from "@nestjs/common";
import subsetFont from "subset-font";
import { PLAYER_WEBFONTS, getOrnament, normalizeTheme } from "@actiwave/theme";
import { playerUiText } from "@actiwave/runtime-react/strings";
import type { PlayBundle } from "@actiwave/runtime-core";

const log = new Logger("PlayerFonts");
const ASCII = Array.from({ length: 95 }, (_, i) => String.fromCharCode(32 + i)).join("");
/** 保留版权、授权与授权链接(OFL 要求随字体附带授权) */
const NAME_IDS = [0, 1, 2, 3, 4, 5, 6, 13, 14];

export type FontSubsetter = (font: Buffer, text: string) => Promise<Uint8Array>;
let subsetter: FontSubsetter = (font, text) => subsetFont(font, text, { targetFormat: "woff2", preserveNameIds: NAME_IDS });
/** 测试用:换成不依赖真实字体的子集器;传 null 复原 */
export function setFontSubsetterForTest(next: FontSubsetter | null): void {
  subsetter = next ?? ((font, text) => subsetFont(font, text, { targetFormat: "woff2", preserveNameIds: NAME_IDS }));
}

/** 发布包里的全部文本(去掉文件地址),去重后的字符 */
export function bundleText(bundle: unknown): string {
  const chars = new Set<string>();
  const walk = (v: unknown) => {
    if (typeof v === "string") {
      if (v.startsWith("/api/files/") || /^https?:\/\//.test(v)) return;
      for (const ch of v) chars.add(ch);
    } else if (Array.isArray(v)) v.forEach(walk);
    else if (v && typeof v === "object") Object.values(v).forEach(walk);
  };
  walk(bundle);
  for (const ch of playerUiText() + ASCII) chars.add(ch);
  return [...chars].sort().join("");
}

/** 作品主题声明的网页字体;没有时 null */
export function playerFontOf(bundle: Pick<PlayBundle, "theme">): (typeof PLAYER_WEBFONTS)[string] | null {
  if (!bundle.theme) return null;
  const id = getOrnament(normalizeTheme(bundle.theme).ornament)?.playerFont;
  return id ? (PLAYER_WEBFONTS[id] ?? null) : null;
}

export interface BuiltFont {
  family: string;
  storageKey: string;
  bytes: Uint8Array;
  sha256: string;
}

/** 生成子集;不需要字体或源文件缺失时 null */
export async function buildPlayerFont(projectId: string, bundle: PlayBundle, dir: string): Promise<BuiltFont | null> {
  const font = playerFontOf(bundle);
  if (!font) return null;
  let source: Buffer;
  try {
    source = await readFile(join(dir, font.file));
  } catch {
    log.warn(`源字体缺失,跳过网页字体:${join(dir, font.file)}`);
    return null;
  }
  const started = Date.now();
  const text = bundleText(bundle);
  const bytes = await subsetter(source, text);
  const sha256 = createHash("sha256").update(bytes).digest("hex");
  log.log(`网页字体子集 ${font.family}:${[...text].length} 字,${bytes.byteLength} 字节,${Date.now() - started} ms`);
  return { family: font.family, storageKey: `${projectId}/fonts/${sha256.slice(0, 24)}.woff2`, bytes, sha256 };
}

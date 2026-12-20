/**
 * 接入我的 Codex 第三期(ADR-092):出图交给创作者电脑上的 Codex。这里是 server 这边的小工具:
 * 参考图按资产找文件,收图时认格式、读尺寸(只认 PNG、JPEG、WebP,文件头和尺寸对不上就拒收)。
 */
import type { CAssetRow } from "@actiwave/db";

/** 收图的上限:Codex 出的 PNG 一般 2 到 3 MB */
export const IMAGE_MAX_BYTES = 25 * 1024 * 1024;
/** 边长范围:太小的多半不是正经出图,太大的不收 */
export const IMAGE_MIN_SIDE = 256;
export const IMAGE_MAX_SIDE = 8192;

/** 图资产(单张或图组的某一张)的文件 key;和 agent 的 asset-ref 同一个规则 */
export function imageKeyOf(asset: Pick<CAssetRow, "storageKey" | "provenance">, variant?: string): string | null {
  if (!asset.storageKey) return null;
  const items = (asset.provenance as { items?: { slot: string; ext?: string; storageKey?: string }[] } | null)?.items;
  if (Array.isArray(items) && items.length > 0) {
    const first = (variant ? items.find((it) => it.slot === variant && it.ext) : undefined) ?? items.find((it) => it.ext);
    return first ? first.storageKey ?? `${asset.storageKey}/${first.slot}.${first.ext}` : null;
  }
  return asset.storageKey;
}

export const mimeOfKey = (key: string) => (key.endsWith(".png") ? "image/png" : key.endsWith(".webp") ? "image/webp" : "image/jpeg");

export interface ImageInfo { mime: "image/png" | "image/jpeg" | "image/webp"; ext: "png" | "jpg" | "webp"; width: number; height: number }

/** 认图片格式并读尺寸;认不出或文件不完整返回 null */
export function sniffImage(b: Uint8Array): ImageInfo | null {
  const buf = Buffer.from(b.buffer, b.byteOffset, b.byteLength);
  if (buf.length < 32) return null;
  // PNG:签名 + IHDR(宽高在 16、20)
  if (buf.readUInt32BE(0) === 0x89504e47 && buf.readUInt32BE(4) === 0x0d0a1a0a && buf.toString("ascii", 12, 16) === "IHDR") {
    return { mime: "image/png", ext: "png", width: buf.readUInt32BE(16), height: buf.readUInt32BE(20) };
  }
  // JPEG:找第一个 SOF 段
  if (buf[0] === 0xff && buf[1] === 0xd8) {
    let i = 2;
    while (i + 9 < buf.length) {
      if (buf[i] !== 0xff) return null;
      const marker = buf[i + 1]!;
      if (marker === 0xd8 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) { i += 2; continue; }
      const len = buf.readUInt16BE(i + 2);
      if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
        return { mime: "image/jpeg", ext: "jpg", width: buf.readUInt16BE(i + 7), height: buf.readUInt16BE(i + 5) };
      }
      i += 2 + len;
    }
    return null;
  }
  // WebP:RIFF....WEBP + VP8 / VP8L / VP8X
  if (buf.toString("ascii", 0, 4) === "RIFF" && buf.toString("ascii", 8, 12) === "WEBP") {
    const chunk = buf.toString("ascii", 12, 16);
    if (chunk === "VP8 " && buf.length >= 30) return { mime: "image/webp", ext: "webp", width: buf.readUInt16LE(26) & 0x3fff, height: buf.readUInt16LE(28) & 0x3fff };
    if (chunk === "VP8L" && buf.length >= 25) {
      const bits = buf.readUInt32LE(21);
      return { mime: "image/webp", ext: "webp", width: (bits & 0x3fff) + 1, height: ((bits >> 14) & 0x3fff) + 1 };
    }
    if (chunk === "VP8X" && buf.length >= 30) {
      return { mime: "image/webp", ext: "webp", width: 1 + buf.readUIntLE(24, 3), height: 1 + buf.readUIntLE(27, 3) };
    }
  }
  return null;
}

/** 收到的图能不能用:格式认得、尺寸在范围里;不能用返回原因 */
export function imageProblem(bytes: Uint8Array, declared?: string): { info: ImageInfo } | { problem: string } {
  if (bytes.byteLength === 0) return { problem: "没有收到图片" };
  if (bytes.byteLength > IMAGE_MAX_BYTES) return { problem: `图片太大（${Math.round(bytes.byteLength / 1024 / 1024)} MB）` };
  const info = sniffImage(bytes);
  if (!info) return { problem: "收到的文件不是 PNG、JPEG 或 WebP 图片" };
  if (declared && declared.split(";")[0]!.trim() !== info.mime) return { problem: "图片的格式和声明的不一致" };
  const { width, height } = info;
  if (width < IMAGE_MIN_SIDE || height < IMAGE_MIN_SIDE) return { problem: `图片太小（${width}×${height}）` };
  if (width > IMAGE_MAX_SIDE || height > IMAGE_MAX_SIDE) return { problem: `图片太大（${width}×${height}）` };
  return { info };
}

/** 交给 Codex 的参考图最多几张(实测 Codex 收参考图;分镜的出图一次只带一张人物参考) */
export const LOCAL_IMAGE_REFS = 1;

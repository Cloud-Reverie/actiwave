import type { WorkIcon } from "./package-android";
import { isFilesUrl, storageKeyOf } from "../awpkg";

/**
 * 用作品封面做安卓图标(ADR-099):图交给工具箱(ADR-070,内网 ffmpeg)裁,builder 镜像里不放图像处理库。
 * 自适应图标的底图是 108 份宽,桌面只露出中间 72 份:封面居中裁成方形正好放进露出的部分,外圈用封面的模糊版补上。
 */
const LAYER_SIZE = 432; // 108dp × 4(最高密度)
const LAYER_INSET = 72; // 18dp × 4
const SQUARE_SIZE = 192; // 48dp × 4

export async function workIcon(bundle: Record<string, unknown>, toolboxUrl = process.env.TOOLBOX_URL): Promise<WorkIcon | null> {
  const cover = ((bundle.meta ?? {}) as { coverUrl?: unknown }).coverUrl;
  if (typeof cover !== "string" || !isFilesUrl(cover)) return null;
  const base = toolboxUrl?.trim().replace(/\/+$/, "");
  if (!base) throw new Error("没有配置工具箱(TOOLBOX_URL),做不出封面图标");
  const key = storageKeyOf(cover);
  return {
    layer: await squareImage(base, key, LAYER_SIZE, LAYER_INSET),
    square: await squareImage(base, key, SQUARE_SIZE, 0),
  };
}

async function squareImage(base: string, key: string, size: number, inset: number): Promise<Buffer> {
  const url = `${base}/ffmpeg/square?key=${encodeURIComponent(key)}&size=${size}&inset=${inset}`;
  let reason = "";
  // 工具箱同时只做两件事,忙的时候回 503;重启中连不上也等一等再试
  for (let attempt = 0; attempt < 5; attempt++) {
    if (attempt) await new Promise((r) => setTimeout(r, 2000));
    try {
      const res = await fetch(url, { signal: AbortSignal.timeout(30_000) });
      if (res.ok) return Buffer.from(await res.arrayBuffer());
      reason = `工具箱返回 ${res.status}`;
      if (res.status !== 503) break;
    } catch (error) {
      reason = `连不上工具箱(${error instanceof Error ? error.message : String(error)})`;
    }
  }
  throw new Error(`用封面做图标没有成功:${reason}`);
}

/**
 * 给视频地址加媒体片段 `#t=0.001`：不给 poster 时，浏览器（含 iOS Safari 的 preload=metadata）
 * 会画出视频自己的首帧，而不是黑底或一张与视频无关的图。已带片段的地址原样返回。
 */
export function firstFrameSrc(url: string): string {
  return url.includes("#") ? url : `${url}#t=0.001`;
}

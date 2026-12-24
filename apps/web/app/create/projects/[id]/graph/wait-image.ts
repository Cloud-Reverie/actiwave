import { api } from "@actiwave/api/client";

/** 等图片任务完成:就绪返回地址,失败或超时抛错 */
export async function waitImageUrl(projectId: string, assetId: string, timeoutMs = 180_000): Promise<string> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    await new Promise((r) => setTimeout(r, 2000));
    const st = await api.creatorGetAsset(projectId, assetId);
    if (st.status === "ready" && st.url) return st.url;
    if (st.status === "failed") throw new Error(typeof st.meta?.error === "string" ? st.meta.error : "生成失败");
  }
  throw new Error("生成超时，可稍后在任务队列查看");
}

/// <reference lib="webworker" />
/**
 * 路径表计算(整改计划 3.1,D6):在 Web Worker 里跑 runtime-core 穷举,不卡页面。
 * 收到 { bundle, maxPaths },回 { ok: true, report } 或 { ok: false, error }。
 */
import { enumeratePaths, type PlayBundle } from "@actiwave/runtime-core";

self.onmessage = (e: MessageEvent<{ bundle: PlayBundle; maxPaths?: number }>) => {
  try {
    const report = enumeratePaths(e.data.bundle, { maxPaths: e.data.maxPaths });
    self.postMessage({ ok: true, report });
  } catch (err) {
    self.postMessage({ ok: false, error: err instanceof Error ? err.message : String(err) });
  }
};

/// <reference lib="webworker" />
/**
 * 路径表计算(整改计划 3.1,D6):在 Web Worker 里跑 runtime-core 的 analyzePaths,不卡页面。
 * 收到 { bundle },回 { ok: true, report } 或 { ok: false, error }。
 */
import { analyzePaths, type PlayBundle } from "@actiwave/runtime-core";

self.onmessage = (e: MessageEvent<{ bundle: PlayBundle }>) => {
  try {
    self.postMessage({ ok: true, report: analyzePaths(e.data.bundle) });
  } catch (err) {
    self.postMessage({ ok: false, error: err instanceof Error ? err.message : String(err) });
  }
};

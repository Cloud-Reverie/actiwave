import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { PlayEventBatch } from "@actiwave/api";
import { PLAY_FLUSH_MS, createPlayTelemetry, trackingRefused } from "./play-telemetry";

describe("网页播放页埋点(ADR-062)", () => {
  let sent: { workId: string; batch: PlayEventBatch }[];
  const send = (workId: string, batch: PlayEventBatch) => void sent.push({ workId, batch });
  const make = (env = {}) => createPlayTelemetry({ workId: "w1", version: 3, send, env, session: "sess_abcdefgh", target: null });

  beforeEach(() => {
    sent = [];
    vi.useFakeTimers();
  });
  afterEach(() => vi.useRealTimers());

  it("10 秒攒一批发出,带作品、版本、会话与端", () => {
    const t = make();
    t.track({ type: "start", key: "new" });
    t.track({ type: "shot", key: "s1" });
    expect(sent).toHaveLength(0);
    vi.advanceTimersByTime(PLAY_FLUSH_MS);
    expect(sent).toEqual([{ workId: "w1", batch: { version: 3, session: "sess_abcdefgh", platform: "web", events: [{ type: "start", key: "new" }, { type: "shot", key: "s1" }] } }]);
  });

  it("满 20 条立即发;卸载时把剩下的发完;重新挂载后照常收(开发模式双挂载)", () => {
    const t = make();
    for (let i = 0; i < 23; i++) t.track({ type: "shot", key: `s${i}` });
    expect(sent.map((s) => s.batch.events.length)).toEqual([20]);
    t.dispose();
    expect(sent.map((s) => s.batch.events.length)).toEqual([20, 3]);
    t.track({ type: "shot", key: "again" });
    vi.advanceTimersByTime(PLAY_FLUSH_MS);
    expect(sent.map((s) => s.batch.events.length)).toEqual([20, 3, 1]);
  });

  it("首屏加载时长每个实例只记一次", () => {
    const t = make();
    t.trackLoad(812.4);
    t.trackLoad(900);
    t.flush();
    expect(sent[0]!.batch.events).toEqual([{ type: "load", ms: 812 }]);
  });

  it("页面隐藏时立即发出", () => {
    const listeners: Record<string, () => void> = {};
    const target = { addEventListener: (k: string, f: () => void) => void (listeners[k] = f), removeEventListener: (k: string) => void delete listeners[k] };
    const t = createPlayTelemetry({ workId: "w1", version: 1, send, session: "sess_abcdefgh", target: target as never });
    t.track({ type: "start" });
    listeners.pagehide!();
    expect(sent).toHaveLength(1);
    t.dispose();
    expect(listeners).toEqual({});
  });

  it("请勿追踪或全局隐私控制时完全不上报", () => {
    expect(trackingRefused({ doNotTrack: "1" })).toBe(true);
    expect(trackingRefused({ globalPrivacyControl: true })).toBe(true);
    expect(trackingRefused({ doNotTrack: "0" })).toBe(false);
    const t = make({ globalPrivacyControl: true });
    t.track({ type: "start" });
    t.flush();
    expect(sent).toHaveLength(0);
  });

  it("发送抛错不影响后续", () => {
    const t = createPlayTelemetry({ workId: "w1", version: 1, send: () => { throw new Error("offline"); }, session: "sess_abcdefgh", target: null });
    t.track({ type: "start" });
    expect(() => t.flush()).not.toThrow();
  });
});

import { describe, expect, it } from "vitest";
import { DEFAULT_PREFS, PREFS_KEY, loadPrefs, normalizePrefs, savePrefs, type PrefsStore } from "./prefs";

const memory = (): PrefsStore & { data: Map<string, string> } => {
  const data = new Map<string, string>();
  return { data, getItem: (k) => data.get(k) ?? null, setItem: (k, v) => void data.set(k, v) };
};

describe("玩家偏好（A8）", () => {
  it("读写往返；键与存档分开", () => {
    const store = memory();
    savePrefs({ version: 1, bgmVolume: 0.4, voiceVolume: 0.8, muted: true, locale: "en" }, store);
    expect([...store.data.keys()]).toEqual([PREFS_KEY]);
    expect(PREFS_KEY.startsWith("actiwave.save")).toBe(false);
    expect(loadPrefs(store)).toEqual({ version: 1, bgmVolume: 0.4, voiceVolume: 0.8, muted: true, locale: "en" });
  });

  it("没有或损坏时用默认值", () => {
    expect(loadPrefs(memory())).toEqual(DEFAULT_PREFS);
    const bad = memory();
    bad.setItem(PREFS_KEY, "{not json");
    expect(loadPrefs(bad)).toEqual(DEFAULT_PREFS);
    expect(loadPrefs(null)).toEqual(DEFAULT_PREFS);
  });

  it("归一化：音量夹到 0～1、未知语言丢弃、静音只认 true", () => {
    expect(normalizePrefs({ bgmVolume: 3, voiceVolume: -1, muted: "yes", locale: "fr" })).toEqual({ version: 1, bgmVolume: 1, voiceVolume: 0, muted: false });
    expect(normalizePrefs({ bgmVolume: 0.333333 }).bgmVolume).toBe(0.33);
  });

  it("配音语言：只记「原声」，跟随语言是缺省不写；不认识的丢弃", () => {
    expect(normalizePrefs({ dubbing: "original" }).dubbing).toBe("original");
    expect(normalizePrefs({ dubbing: "follow" })).not.toHaveProperty("dubbing");
    expect(normalizePrefs({ dubbing: "ja" })).not.toHaveProperty("dubbing");
  });

  it("写入时也归一化；存储抛错不影响调用方", () => {
    const store = memory();
    savePrefs({ ...DEFAULT_PREFS, bgmVolume: 7 }, store);
    expect(JSON.parse(store.data.get(PREFS_KEY)!).bgmVolume).toBe(1);
    expect(() => savePrefs(DEFAULT_PREFS, { getItem: () => null, setItem: () => { throw new Error("quota"); } })).not.toThrow();
  });
});

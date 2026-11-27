import { describe, expect, it } from "vitest";
import { stringsFor } from "./i18n";
import { ZH_SCROLL_LABELS } from "./scroll";

const CJK = /[㐀-鿿豈-﫿　-〿＀-￯]/;

describe("界面文案（A10）", () => {
  it("英文界面没有中文残留（含全角标点）", () => {
    const en = stringsFor("en");
    for (const [key, value] of Object.entries(en)) expect(CJK.test(value), `${key}: ${value}`).toBe(false);
  });

  it("中英两套键一致，且都不为空", () => {
    const zh = stringsFor("zh");
    const en = stringsFor("en");
    expect(Object.keys(en).sort()).toEqual(Object.keys(zh).sort());
    for (const [key, value] of [...Object.entries(zh), ...Object.entries(en)]) expect(value.length, key).toBeGreaterThan(0);
  });

  it("长卷固定文案的中文缺省值与播放器中文文案一致（编辑器与回廊说法相同）", () => {
    const zh = stringsFor("zh");
    expect(ZH_SCROLL_LABELS).toEqual({ ending: zh.scrollEnding, endingMissing: zh.scrollEndingMissing, start: zh.scrollStart });
  });
});

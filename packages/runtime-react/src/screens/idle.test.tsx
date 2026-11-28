import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { derivePlayerTokens, getPreset, normalizeTheme } from "@actiwave/theme";
import { makePlayerStyles } from "../styles";
import { StylesContext } from "../styles-context";
import { IDLE_FADE_MS, IdleLoop, idleFadeAt, idleWindow, nextIdleIndex } from "./idle";

/** 选择时的待机画面（ADR-063 C8）：区间夹取、淡化时刻与轮换顺序 */

describe("待机片段的播放区间", () => {
  it("from/to 夹到视频时长里；没写就是整段", () => {
    expect(idleWindow({ url: "a" }, 6)).toEqual({ start: 0, end: 6 });
    expect(idleWindow({ url: "a", from: 1, to: 4 }, 6)).toEqual({ start: 1, end: 4 });
    expect(idleWindow({ url: "a", from: 2, to: 30 }, 6)).toEqual({ start: 2, end: 6 });
  });

  it("夹完太短（作者按旧视频选的区间、视频换短了）：退回整段", () => {
    expect(idleWindow({ url: "a", from: 5.8, to: 9 }, 6)).toEqual({ start: 0, end: 6 });
  });

  it("时长未知（元数据还没到）：区间原样，没写结尾就是无穷", () => {
    expect(idleWindow({ url: "a", from: 1 }, NaN)).toEqual({ start: 1, end: Infinity });
  });

  it("结束前一个淡化时长开始淡；区间很短时取中点", () => {
    expect(idleFadeAt({ start: 1, end: 4 })).toBeCloseTo(4 - IDLE_FADE_MS / 1000);
    expect(idleFadeAt({ start: 0, end: 0.6 })).toBeCloseTo(0.3);
  });

  it("多段按顺序轮换，最后一段接回第一段；一段时总是它自己", () => {
    expect([0, 1, 2].map((i) => nextIdleIndex(i, 3))).toEqual([1, 2, 0]);
    expect(nextIdleIndex(0, 1)).toBe(0);
  });
});

describe("待机画面层", () => {
  const styles = makePlayerStyles(derivePlayerTokens(normalizeTheme(getPreset("tang")!.theme)));
  const render = (clips: { url: string; from?: number; to?: number }[]) =>
    renderToStaticMarkup(
      <StylesContext.Provider value={styles}>
        <IdleLoop clips={clips} srcOf={(u) => (u === "/v/a.mp4" ? "blob:a" : u)} visible halted={false} />
      </StylesContext.Provider>,
    );

  it("两个槽：第一段在播、第二段等着；预载好的用 Blob 地址；开播前整层透明", () => {
    const html = render([{ url: "/v/a.mp4", from: 1, to: 3 }, { url: "/v/b.mp4" }]);
    expect(html.match(/<video/g)).toHaveLength(2);
    expect(html).toContain('src="blob:a"');
    expect(html).toContain('src="/v/b.mp4"');
    expect(html).toContain('data-idle-loop="loading"');
    expect(html).toMatch(/data-idle-loop="loading" style="[^"]*opacity:0/);
  });

  it("只有一段：两个槽放同一段，到结尾淡回它自己的开头", () => {
    const html = render([{ url: "/v/b.mp4" }]);
    expect(html.match(/src="\/v\/b\.mp4"/g)).toHaveLength(2);
  });
});

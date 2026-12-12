import { describe, expect, it } from "vitest";
import { visibilityText } from "./work-status";

describe("visibilityText", () => {
  it("已发布直接显示可见范围", () => {
    expect(visibilityText("published", "public")).toBe("公开");
    expect(visibilityText("published", "unlisted")).toBe("链接可见");
  });
  it("没发布时写成「发布后…」", () => {
    expect(visibilityText("draft", "public")).toBe("发布后公开");
    expect(visibilityText("offline", "unlisted")).toBe("发布后链接可见");
  });
  it("仅自己可见不加前缀", () => {
    expect(visibilityText("draft", "private")).toBe("仅自己可见");
  });
});

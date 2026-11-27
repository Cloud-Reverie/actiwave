import { describe, expect, it } from "vitest";
import { gameKeyAction } from "./keys";

const base = { view: "beat" as const, suspended: false, video: false, clickable: true };

describe("游戏快捷键（A8）", () => {
  it("空格暂停；焦点在按钮上时让按钮自己处理", () => {
    expect(gameKeyAction({ key: " " }, base)).toBe("pause");
    expect(gameKeyAction({ key: " ", code: "Space" }, { ...base, targetTag: "BUTTON" })).toBeNull();
  });

  it("方向键：有视频时快进快退，没有视频时 → 推进（可点时）", () => {
    expect(gameKeyAction({ key: "ArrowRight" }, { ...base, video: true })).toBe("forward");
    expect(gameKeyAction({ key: "ArrowLeft" }, { ...base, video: true })).toBe("rewind");
    expect(gameKeyAction({ key: "ArrowRight" }, base)).toBe("advance");
    expect(gameKeyAction({ key: "ArrowRight" }, { ...base, clickable: false })).toBeNull();
    expect(gameKeyAction({ key: "ArrowLeft" }, base)).toBeNull();
  });

  it("选择卡、选角、结局时不响应（方向键留给选项）", () => {
    for (const view of ["choices", "select", "end"] as const) {
      for (const key of [" ", "ArrowRight", "ArrowLeft"]) expect(gameKeyAction({ key }, { ...base, view, video: true }), `${view} ${key}`).toBeNull();
    }
  });

  it("设置页开着、输入框里、带修饰键时不响应", () => {
    expect(gameKeyAction({ key: " " }, { ...base, suspended: true })).toBeNull();
    expect(gameKeyAction({ key: "ArrowRight" }, { ...base, targetTag: "INPUT" })).toBeNull();
    expect(gameKeyAction({ key: "ArrowRight" }, { ...base, editable: true })).toBeNull();
    expect(gameKeyAction({ key: "ArrowRight", metaKey: true }, base)).toBeNull();
  });
});

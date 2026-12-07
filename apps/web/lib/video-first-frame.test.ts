import { describe, expect, it } from "vitest";
import { firstFrameSrc } from "./video-first-frame";

describe("firstFrameSrc", () => {
  it("加 #t 片段,已有片段不动", () => {
    expect(firstFrameSrc("/api/files/a.mp4")).toBe("/api/files/a.mp4#t=0.001");
    expect(firstFrameSrc("/api/files/a.mp4#t=2")).toBe("/api/files/a.mp4#t=2");
  });
});

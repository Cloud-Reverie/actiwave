import { describe, expect, it } from "vitest";
import { withGenDefault } from "./gen-defaults";

describe("withGenDefault", () => {
  it("改一项不动别的项;传 undefined 去掉这一项", () => {
    const now = { videoModelId: "v", resolution: "720p" };
    expect(withGenDefault(now, "promptModelId", "p")).toEqual({ videoModelId: "v", resolution: "720p", promptModelId: "p" });
    expect(withGenDefault({ ...now, promptModelId: "p" }, "promptModelId", undefined)).toEqual(now);
    expect(now).toEqual({ videoModelId: "v", resolution: "720p" });
  });
});

import { describe, expect, it } from "vitest";
import { withGenDefault } from "./gen-defaults";

describe("withGenDefault", () => {
  it("改一项不动别的项;传 undefined 去掉这一项", () => {
    const now = { videoModelKey: "v", resolution: "720p" };
    expect(withGenDefault(now, "promptModelKey", "p")).toEqual({ videoModelKey: "v", resolution: "720p", promptModelKey: "p" });
    expect(withGenDefault({ ...now, promptModelKey: "p" }, "promptModelKey", undefined)).toEqual(now);
    expect(now).toEqual({ videoModelKey: "v", resolution: "720p" });
  });
});

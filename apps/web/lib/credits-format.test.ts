import { describe, expect, it } from "vitest";
import { shortPoints } from "./credits-format";

describe("shortPoints", () => {
  it.each([
    [0, "0.0 点"],
    [999_900, "999.9 点"],
    [9_999_900, "9,999 点"],
    [12_390_000, "1.2万 点"],
    [999_999_999, "99.9万 点"],
    [7_150_000_000, "715万 点"],
    [9_999_999_999, "999万 点"],
    [150_000_000_000, "1.5亿 点"],
    [9_999_999_000_000, "99亿 点"],
  ])("%i", (mpt, text) => expect(shortPoints(mpt)).toBe(text));
});

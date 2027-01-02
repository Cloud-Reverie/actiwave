import { readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { safe } from "./layout";

describe("安全区（ADR-103）", () => {
  it("浏览器报的和壳层量的取大的，都没有时是 0", () => {
    expect(safe.top("12px")).toBe("calc(12px + max(env(safe-area-inset-top, 0px), var(--aw-inset-top, 0px)))");
  });

  it("只有 layout.ts 直接读 env(safe-area-inset-*)：别处写死的话，安卓壳量出来的值就用不上", () => {
    const dir = fileURLToPath(new URL(".", import.meta.url));
    const files = readdirSync(dir, { recursive: true, encoding: "utf8" }).filter((f) => /\.tsx?$/.test(f) && !/^layout(\.test)?\.ts$/.test(f));
    expect(files.filter((f) => readFileSync(`${dir}/${f}`, "utf8").includes("env(safe-area"))).toEqual([]);
  });
});

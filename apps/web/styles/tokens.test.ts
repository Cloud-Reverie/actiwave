import { readFileSync } from "node:fs";
import { join } from "node:path";
import { DEFAULT_THEME, resolveTheme } from "@actiwave/theme";
import { describe, expect, it } from "vitest";

describe("tokens.css 内容层默认值", () => {
  it("--sc-* 与凌波主题的推导结果一致", () => {
    const css = readFileSync(join(__dirname, "tokens.css"), "utf8");
    const declared = Object.fromEntries([...css.matchAll(/(--sc-[a-z-]+):\s*([^;]+);/g)].map((m) => [m[1], m[2]!.trim()]));
    expect(declared).toEqual(resolveTheme(DEFAULT_THEME).scroll);
  });
});

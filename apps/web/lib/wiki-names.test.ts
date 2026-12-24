import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { articleText, wikiArticles, type WikiFacts } from "@actiwave/wiki";
import { describe, expect, it } from "vitest";

/**
 * 凌波 Wiki 里写到的按钮和页面名字(「」里的),网页代码里都要找得到(ADR-094):
 * 改了界面上的字而没改 Wiki,这里会报出来,免得小秘书照着旧名字教人。
 */
const root = join(__dirname, "..");
const source = ["app", "components", "lib"]
  .flatMap((dir) => readdirSync(join(root, dir), { recursive: true, encoding: "utf8" }).map((f) => join(root, dir, f)))
  .filter((f) => /\.tsx?$/.test(f) && !f.endsWith(".test.ts"))
  .map((f) => readFileSync(f, "utf8"))
  .join("\n");

/** 举例用的故事内容,不是界面上的字 */
const EXAMPLES = new Set(["深夜，陈默收到一个包裹", "信任大于 3", "信任 +1", "林晚的信任", "拿到了钥匙", "第一章之后可以先去沉船，也可以先去采珠场"]);

const facts: WikiFacts = { signedIn: false, plan: null, left: null, frame: null, videos: [], join: "open" };

describe("凌波 Wiki 里的界面名字", () => {
  it.each(wikiArticles().map((a) => [a.title, a] as const))("《%s》写到的名字都在网页里", (_title, article) => {
    const names = [...articleText(article, facts).matchAll(/「([^」]+)」/g)].map((m) => m[1]!);
    expect(names.filter((n) => !EXAMPLES.has(n) && !source.includes(n))).toEqual([]);
  });
});

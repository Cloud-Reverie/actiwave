#!/usr/bin/env node
/**
 * 禁止在页面样式与组件里写裸色值（剧情长卷与作品主题 T0，ADR-053）。
 * 颜色一律引用 styles/tokens.css 里的语义变量；带透明度写 color-mix(in srgb, var(--x) 14%, transparent)。
 * 例外：tokens.css 本身；url(...) 里的 data URI（SVG 无法引用 CSS 变量）。
 */
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join, relative } from "node:path";

const root = join(import.meta.dirname, "..");
const HEX = /#(?:[0-9a-fA-F]{8}|[0-9a-fA-F]{6}|[0-9a-fA-F]{3,4})\b/g;
const FUNC = /\b(?:rgba?|hsla?|hwb|lab|lch|oklab|oklch)\(/g;
const NAMED = /:\s*[^;{}]*?(?<![\w-])(?:white|black)(?![\w-])/;

function walk(dir, exts, out = []) {
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) {
      if (name !== "node_modules" && !name.startsWith(".")) walk(path, exts, out);
    } else if (exts.some((e) => name.endsWith(e)) && !/\.test\.tsx?$/.test(name)) {
      out.push(path);
    }
  }
  return out;
}

/** 去掉注释与 url(...)，保留换行以便报行号 */
function strip(text, css) {
  const blank = (s) => s.replace(/[^\n]/g, " ");
  let t = text.replace(/\/\*[\s\S]*?\*\//g, blank);
  if (!css) t = t.replace(/(^|[^:])\/\/[^\n]*/g, (m, p) => p + blank(m.slice(p.length)));
  return t.replace(/url\((?:"[^"]*"|'[^']*'|[^)]*)\)/g, blank);
}

const problems = [];
const files = [
  ...walk(join(root, "styles"), [".css"]).filter((f) => !f.endsWith("tokens.css")),
  ...["app", "components", "lib"].flatMap((d) => walk(join(root, d), [".ts", ".tsx", ".css"])),
];
for (const file of files) {
  const css = file.endsWith(".css");
  const lines = strip(readFileSync(file, "utf8"), css).split("\n");
  lines.forEach((line, i) => {
    const hits = [...(line.match(HEX) ?? []), ...(line.match(FUNC) ?? [])];
    if (css && NAMED.test(line)) hits.push("white/black");
    if (hits.length) problems.push(`${relative(root, file)}:${i + 1}  ${hits.join(" ")}  ${line.trim()}`);
  });
}

if (problems.length) {
  console.error(
    `发现 ${problems.length} 处裸色值。请改用 styles/tokens.css 中的语义变量（缺少就先在 tokens.css 新增）：\n` +
      problems.map((p) => `  ${p}`).join("\n"),
  );
  process.exit(1);
}
console.log(`颜色检查通过：${files.length} 个文件没有裸色值。`);

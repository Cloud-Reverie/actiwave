#!/usr/bin/env node
// 原型用:从站点公开接口拉一部已发布作品,生成 .awpkg v1 目录(格式同 apps/builder/src/export/awpkg.ts)。
// 用法: node fetch-awpkg.mjs <站点> <作品id> <输出目录>
import { createHash } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";

const [site, id, out] = process.argv.slice(2);
if (!site || !id || !out) { console.error("用法: fetch-awpkg.mjs <site> <workId> <outDir>"); process.exit(2); }

const PREFIX = "/api/files/";
const res = await fetch(`${site}/api/works/${id}/versions/latest/bundle`);
if (!res.ok) throw new Error(`bundle ${res.status}`);
const { version, bundle } = await res.json();

const urls = [];
const walk = (n) => {
  if (typeof n === "string") { if (n.startsWith(PREFIX) && !urls.includes(n)) urls.push(n); return; }
  if (Array.isArray(n)) return n.forEach(walk);
  if (n && typeof n === "object") Object.values(n).forEach(walk);
};
walk(bundle);

const files = [];
let total = 0;
for (const url of urls) {
  const key = url.slice(PREFIX.length);
  const r = await fetch(site + url);
  if (!r.ok) throw new Error(`${url} ${r.status}`);
  const body = new Uint8Array(await r.arrayBuffer());
  const path = `data/${key}`;
  await mkdir(dirname(join(out, path)), { recursive: true });
  await writeFile(join(out, path), body);
  files.push({ key, path, size: body.byteLength, sha256: createHash("sha256").update(body).digest("hex") });
  total += body.byteLength;
  process.stdout.write(`\r${files.length}/${urls.length} ${(total / 1e6).toFixed(1)} MB`);
}
const rewrite = (n) => {
  if (typeof n === "string") return n.startsWith(PREFIX) ? `awpkg://${n.slice(PREFIX.length)}` : n;
  if (Array.isArray(n)) return n.map(rewrite);
  if (n && typeof n === "object") return Object.fromEntries(Object.entries(n).map(([k, v]) => [k, rewrite(v)]));
  return n;
};
await writeFile(join(out, "bundle.json"), JSON.stringify(rewrite(bundle)));
await writeFile(join(out, "manifest.json"), JSON.stringify({
  format: "awpkg", schemaVersion: 1, projectId: id, version, title: bundle.meta?.title ?? "",
  createdAt: new Date().toISOString(), generator: "prototype/fetch-awpkg", bundle: "bundle.json", files,
}, null, 2));
console.log(`\n完成: v${version}, ${files.length} 个文件, ${(total / 1e6).toFixed(1)} MB → ${out}`);

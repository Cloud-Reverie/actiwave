#!/usr/bin/env node
// 浏览器预览用:把一个 .awpkg 内容目录以 HTTP 提供(带 CORS 与单段 Range,视频可拖动)。
// 用法: node serve-content.mjs <内容目录> [端口=8099]
import { createReadStream, statSync } from "node:fs";
import { createServer } from "node:http";
import { extname, join, normalize, sep } from "node:path";

const [dir, port = "8099"] = process.argv.slice(2);
if (!dir) { console.error("用法: serve-content.mjs <contentDir> [port]"); process.exit(2); }
const root = normalize(dir);
const MIME = { ".json": "application/json", ".mp4": "video/mp4", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".png": "image/png", ".webp": "image/webp", ".mp3": "audio/mpeg", ".woff2": "font/woff2" };

createServer((req, res) => {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Headers", "Range");
  res.setHeader("Access-Control-Expose-Headers", "Content-Range, Content-Length, Accept-Ranges");
  if (req.method === "OPTIONS") return res.writeHead(204).end();
  const path = normalize(join(root, decodeURIComponent(new URL(req.url, "http://x").pathname)));
  if (path !== root && !path.startsWith(root + sep)) return res.writeHead(400).end();
  let size;
  try { const st = statSync(path); if (!st.isFile()) throw 0; size = st.size; } catch { return res.writeHead(404).end(); }
  const type = MIME[extname(path).toLowerCase()] ?? "application/octet-stream";
  const m = /^bytes=(\d*)-(\d*)$/.exec(req.headers.range ?? "");
  if (m) {
    const start = m[1] ? Number(m[1]) : size - Number(m[2]);
    const end = m[1] && m[2] ? Math.min(Number(m[2]), size - 1) : size - 1;
    if (start > end || start >= size) return res.writeHead(416, { "Content-Range": `bytes */${size}` }).end();
    res.writeHead(206, { "Content-Type": type, "Accept-Ranges": "bytes", "Content-Range": `bytes ${start}-${end}/${size}`, "Content-Length": end - start + 1 });
    return createReadStream(path, { start, end }).pipe(res);
  }
  res.writeHead(200, { "Content-Type": type, "Accept-Ranges": "bytes", "Content-Length": size });
  createReadStream(path).pipe(res);
}).listen(Number(port), () => console.log(`content server http://localhost:${port} → ${root}`));

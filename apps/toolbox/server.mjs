// 工具箱服务(ADR-070):放依赖重、很少改、不含业务逻辑的工具,接口按工具分路径。
// 只在 compose 内网监听,只读挂载 storage 卷;独立镜像、自己的版本号(VERSION),
// 日常部署不重建也不上传它,版本号变了服务器才就地重建一次。
// 接口:GET /ffmpeg/frame?key=<storage key> → 200 image/jpeg(视频第一帧,最长边 ≤ 1280)
//      GET /health                          → 200 ok
import { createServer } from "node:http";
import { spawn } from "node:child_process";
import { stat } from "node:fs/promises";
import { resolve, sep } from "node:path";

const ROOT = resolve(process.env.STORAGE_DIR ?? "/storage");
const PORT = Number(process.env.PORT ?? 8090);
const MAX_JOBS = Number(process.env.TOOLBOX_MAX_JOBS ?? 2);
const TIMEOUT_MS = Number(process.env.TOOLBOX_TIMEOUT_MS ?? 20_000);
const FFMPEG = process.env.FFMPEG_PATH ?? "ffmpeg";
const VIDEO_EXT = /\.(mp4|m4v|mov|webm)$/i;

/** storage key → 卷内绝对路径;越界、非视频扩展名返回 null */
export function pathOfKey(key, root = ROOT) {
  if (typeof key !== "string" || !key || key.length > 512 || key.includes("\0") || key.includes("\\") || key.startsWith("/")) return null;
  if (key.split("/").some((part) => part === ".." || part === "." || part === "")) return null;
  if (!VIDEO_EXT.test(key)) return null;
  const full = resolve(root, key);
  return full.startsWith(root + sep) ? full : null;
}

/** 截第一帧为 JPEG;超时或 ffmpeg 失败抛错 */
export function firstFrame(file, { ffmpeg = FFMPEG, timeoutMs = TIMEOUT_MS } = {}) {
  return new Promise((ok, fail) => {
    const args = ["-hide_banner", "-loglevel", "error", "-nostdin", "-i", file, "-frames:v", "1", "-an",
      "-vf", "scale='min(1280,iw)':'min(1280,ih)':force_original_aspect_ratio=decrease",
      "-f", "image2", "-c:v", "mjpeg", "-q:v", "3", "pipe:1"];
    const child = spawn(ffmpeg, args, { stdio: ["ignore", "pipe", "pipe"] });
    const out = [], err = [];
    const timer = setTimeout(() => child.kill("SIGKILL"), timeoutMs);
    child.stdout.on("data", (c) => out.push(c));
    child.stderr.on("data", (c) => { if (err.length < 20) err.push(c); });
    child.on("error", (e) => { clearTimeout(timer); fail(e); });
    child.on("close", (code, signal) => {
      clearTimeout(timer);
      const jpeg = Buffer.concat(out);
      if (code === 0 && jpeg.length > 0) ok(jpeg);
      else fail(new Error(signal ? `ffmpeg 超时(${signal})` : `ffmpeg 退出 ${code}: ${Buffer.concat(err).toString().slice(0, 300)}`));
    });
  });
}

let running = 0;
export function createApp(opts = {}) {
  const root = opts.root ?? ROOT;
  return createServer(async (req, res) => {
    const url = new URL(req.url ?? "/", "http://toolbox");
    if (req.method === "GET" && url.pathname === "/health") return res.writeHead(200).end("ok");
    if (req.method !== "GET" || url.pathname !== "/ffmpeg/frame") return res.writeHead(404).end();
    const file = pathOfKey(url.searchParams.get("key"), root);
    if (!file) return res.writeHead(400).end("bad key");
    try { if (!(await stat(file)).isFile()) throw new Error(); } catch { return res.writeHead(404).end("not found"); }
    if (running >= (opts.maxJobs ?? MAX_JOBS)) return res.writeHead(503, { "retry-after": "2" }).end("busy");
    running++;
    try {
      const jpeg = await firstFrame(file, opts);
      res.writeHead(200, { "content-type": "image/jpeg", "content-length": jpeg.length }).end(jpeg);
    } catch (e) {
      console.error(JSON.stringify({ msg: "截帧失败", key: url.searchParams.get("key"), err: String(e?.message ?? e) }));
      res.writeHead(422).end("cannot decode");
    } finally {
      running--;
    }
  });
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const server = createApp().listen(PORT, () => console.log(JSON.stringify({ msg: "toolbox 已启动", port: PORT, root: ROOT })));
  const stop = () => server.close(() => process.exit(0));
  process.on("SIGTERM", stop);
  process.on("SIGINT", stop);
}

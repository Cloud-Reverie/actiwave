// 工具箱服务(ADR-070):放依赖重、很少改、不含业务逻辑的工具,接口按工具分路径。
// 只在 compose 内网监听,只读挂载 storage 卷;独立镜像、自己的版本号(VERSION),
// 日常部署不重建也不上传它,版本号变了服务器才就地重建一次。
// 接口:GET /ffmpeg/frame?key=<storage key> → 200 image/jpeg(视频第一帧,最长边 ≤ 1280)
//      GET /ffmpeg/square?key=<storage key>&size=<边长>&inset=<留边>
//                                           → 200 image/png(图片居中裁成方形;inset > 0 时方形缩进这么多,外圈用同一张图的模糊版补)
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
const IMAGE_EXT = /\.(png|jpe?g|webp)$/i;

/** storage key → 卷内绝对路径;越界、扩展名不对返回 null */
export function pathOfKey(key, root = ROOT, ext = VIDEO_EXT) {
  if (typeof key !== "string" || !key || key.length > 512 || key.includes("\0") || key.includes("\\") || key.startsWith("/")) return null;
  if (key.split("/").some((part) => part === ".." || part === "." || part === "")) return null;
  if (!ext.test(key)) return null;
  const full = resolve(root, key);
  return full.startsWith(root + sep) ? full : null;
}

/** 截第一帧为 JPEG */
export function firstFrame(file, opts) {
  return runFfmpeg(["-i", file, "-frames:v", "1", "-an",
    "-vf", "scale='min(1280,iw)':'min(1280,ih)':force_original_aspect_ratio=decrease",
    "-f", "image2", "-c:v", "mjpeg", "-q:v", "3", "pipe:1"], opts);
}

/** 图片居中裁成 size × size 的 PNG;inset > 0 时方形画在中间,四周这么宽的一圈接着画封面露不下的部分,再不够用模糊版补 */
export function squareImage(file, size, inset, opts) {
  const inner = size - 2 * inset;
  const cover = (s) => `scale=${s}:${s}:force_original_aspect_ratio=increase:flags=lanczos`;
  const filter = inset === 0
    ? `[0:v]${cover(size)},crop=${size}:${size}`
    : `[0:v]split[a][b];[a]${cover(size)},crop=${size}:${size},boxblur=${Math.max(2, Math.round(size / 20))}[back];` +
      `[b]${cover(inner)},crop='min(iw,${size})':'min(ih,${size})'[front];[back][front]overlay=(W-w)/2:(H-h)/2`;
  return runFfmpeg(["-i", file, "-frames:v", "1", "-filter_complex", `${filter},format=rgb24[out]`, "-map", "[out]",
    "-f", "image2", "-c:v", "png", "pipe:1"], opts);
}

/** 跑一次 ffmpeg,收标准输出;超时或失败抛错 */
function runFfmpeg(args, { ffmpeg = FFMPEG, timeoutMs = TIMEOUT_MS } = {}) {
  return new Promise((ok, fail) => {
    const child = spawn(ffmpeg, ["-hide_banner", "-loglevel", "error", "-nostdin", ...args], { stdio: ["ignore", "pipe", "pipe"] });
    const out = [], err = [];
    const timer = setTimeout(() => child.kill("SIGKILL"), timeoutMs);
    child.stdout.on("data", (c) => out.push(c));
    child.stderr.on("data", (c) => { if (err.length < 20) err.push(c); });
    child.on("error", (e) => { clearTimeout(timer); fail(e); });
    child.on("close", (code, signal) => {
      clearTimeout(timer);
      const image = Buffer.concat(out);
      if (code === 0 && image.length > 0) ok(image);
      else fail(new Error(signal ? `ffmpeg 超时(${signal})` : `ffmpeg 退出 ${code}: ${Buffer.concat(err).toString().slice(0, 300)}`));
    });
  });
}

/** 地址 → 要做的事;参数不对返回 null */
function jobOf(url, root) {
  const key = url.searchParams.get("key");
  if (url.pathname === "/ffmpeg/frame") {
    const file = pathOfKey(key, root);
    return file && { file, type: "image/jpeg", run: (opts) => firstFrame(file, opts) };
  }
  const file = pathOfKey(key, root, IMAGE_EXT);
  const size = Number(url.searchParams.get("size")), inset = Number(url.searchParams.get("inset") ?? 0);
  if (!file || !Number.isInteger(size) || size < 16 || size > 1024 || !Number.isInteger(inset) || inset < 0 || inset * 3 > size) return null;
  return { file, type: "image/png", run: (opts) => squareImage(file, size, inset, opts) };
}

let running = 0;
export function createApp(opts = {}) {
  const root = opts.root ?? ROOT;
  return createServer(async (req, res) => {
    const url = new URL(req.url ?? "/", "http://toolbox");
    if (req.method === "GET" && url.pathname === "/health") return res.writeHead(200).end("ok");
    if (req.method !== "GET" || !["/ffmpeg/frame", "/ffmpeg/square"].includes(url.pathname)) return res.writeHead(404).end();
    const job = jobOf(url, root);
    if (!job) return res.writeHead(400).end("bad request");
    try { if (!(await stat(job.file)).isFile()) throw new Error(); } catch { return res.writeHead(404).end("not found"); }
    if (running >= (opts.maxJobs ?? MAX_JOBS)) return res.writeHead(503, { "retry-after": "2" }).end("busy");
    running++;
    try {
      const image = await job.run(opts);
      res.writeHead(200, { "content-type": job.type, "content-length": image.length }).end(image);
    } catch (e) {
      console.error(JSON.stringify({ msg: "ffmpeg 失败", tool: url.pathname, key: url.searchParams.get("key"), err: String(e?.message ?? e) }));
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

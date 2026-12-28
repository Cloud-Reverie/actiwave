// 工具箱服务(ADR-070):放依赖重、很少改、不含业务逻辑的工具,接口按工具分路径。
// 只在 compose 内网监听,只读挂载 storage 卷;独立镜像、自己的版本号(VERSION),
// 日常部署不重建也不上传它,版本号变了服务器才就地重建一次。
// 接口:GET /ffmpeg/frame?key=<storage key> → 200 image/jpeg(视频第一帧,最长边 ≤ 1280)
//      GET /ffmpeg/square?key=<storage key>&size=<边长>&inset=<留边>
//                                           → 200 image/png(图片居中裁成方形;inset > 0 时方形缩进这么多,外圈用同一张图的模糊版补)
//      GET /speech/tokens?key=<storage key> → 200 application/json({ ms: 声音总长, tokens: [[文字, 毫秒], …] },视频里听出来的话;没有声音或没人说话是空的)
//      GET /health                          → 200 ok
import { createServer } from "node:http";
import { spawn } from "node:child_process";
import { stat } from "node:fs/promises";
import { resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(process.env.STORAGE_DIR ?? "/storage");
const PORT = Number(process.env.PORT ?? 8090);
const MAX_JOBS = Number(process.env.TOOLBOX_MAX_JOBS ?? 2);
const TIMEOUT_MS = Number(process.env.TOOLBOX_TIMEOUT_MS ?? 20_000);
const FFMPEG = process.env.FFMPEG_PATH ?? "ffmpeg";
const SPEECH_TIMEOUT_MS = Number(process.env.TOOLBOX_SPEECH_TIMEOUT_MS ?? 120_000);
const SPEECH_MODEL_DIR = process.env.SPEECH_MODEL_DIR ?? "/opt/speech-model";
/** 听写最多听这么长;拍的视频都在一分钟以内 */
const SPEECH_MAX_SECONDS = 300;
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

/** 视频里听出来的话:每个字从第几毫秒开始(ADR-101)。没有音轨的视频直接是空的 */
export async function speechTokens(file, opts = {}) {
  let pcm;
  try {
    pcm = await runFfmpeg(["-i", file, "-map", "0:a:0?", "-t", String(SPEECH_MAX_SECONDS), "-ac", "1", "-ar", "16000", "-f", "s16le", "pipe:1"], opts);
  } catch (e) {
    if (/does not contain any stream/.test(String(e?.message))) return Buffer.from(JSON.stringify({ ms: 0, tokens: [] }));
    throw e;
  }
  const run = opts.transcribe ?? ((input) => runTool(process.execPath, [SPEECH_SCRIPT, opts.speechModelDir ?? SPEECH_MODEL_DIR], { input, timeoutMs: SPEECH_TIMEOUT_MS, name: "听写" }));
  return run(pcm);
}
const SPEECH_SCRIPT = fileURLToPath(new URL("./speech.mjs", import.meta.url));

/** 跑一次 ffmpeg,收标准输出;超时或失败抛错 */
function runFfmpeg(args, { ffmpeg = FFMPEG, timeoutMs = TIMEOUT_MS } = {}) {
  return runTool(ffmpeg, ["-hide_banner", "-loglevel", "error", "-nostdin", ...args], { timeoutMs, name: "ffmpeg" });
}

/** 跑一个命令,收标准输出;超时、失败或没有输出抛错 */
function runTool(command, args, { input, timeoutMs, name }) {
  return new Promise((ok, fail) => {
    const child = spawn(command, args, { stdio: [input ? "pipe" : "ignore", "pipe", "pipe"] });
    const out = [], err = [];
    const timer = setTimeout(() => child.kill("SIGKILL"), timeoutMs);
    child.stdout.on("data", (c) => out.push(c));
    child.stderr.on("data", (c) => { if (err.length < 20) err.push(c); });
    child.on("error", (e) => { clearTimeout(timer); fail(e); });
    child.on("close", (code, signal) => {
      clearTimeout(timer);
      const body = Buffer.concat(out);
      if (code === 0 && body.length > 0) ok(body);
      else fail(new Error(signal ? `${name} 超时(${signal})` : `${name} 退出 ${code}: ${Buffer.concat(err).toString().slice(0, 300)}`));
    });
    if (input) child.stdin.on("error", () => undefined).end(input); // 进程先退出时写不进去,结果看退出码
  });
}

/** 地址 → 要做的事;参数不对返回 null */
function jobOf(url, root) {
  const key = url.searchParams.get("key");
  if (url.pathname === "/ffmpeg/frame") {
    const file = pathOfKey(key, root);
    return file && { file, type: "image/jpeg", run: (opts) => firstFrame(file, opts) };
  }
  if (url.pathname === "/speech/tokens") {
    const file = pathOfKey(key, root);
    return file && { file, type: "application/json", speech: true, run: (opts) => speechTokens(file, opts) };
  }
  const file = pathOfKey(key, root, IMAGE_EXT);
  const size = Number(url.searchParams.get("size")), inset = Number(url.searchParams.get("inset") ?? 0);
  if (!file || !Number.isInteger(size) || size < 16 || size > 1024 || !Number.isInteger(inset) || inset < 0 || inset * 3 > size) return null;
  return { file, type: "image/png", run: (opts) => squareImage(file, size, inset, opts) };
}

let running = 0;
/** 听写一次占四百多 MB 内存,同时只跑一个 */
let listening = false;
export function createApp(opts = {}) {
  const root = opts.root ?? ROOT;
  return createServer(async (req, res) => {
    const url = new URL(req.url ?? "/", "http://toolbox");
    if (req.method === "GET" && url.pathname === "/health") return res.writeHead(200).end("ok");
    if (req.method !== "GET" || !["/ffmpeg/frame", "/ffmpeg/square", "/speech/tokens"].includes(url.pathname)) return res.writeHead(404).end();
    const job = jobOf(url, root);
    if (!job) return res.writeHead(400).end("bad request");
    try { if (!(await stat(job.file)).isFile()) throw new Error(); } catch { return res.writeHead(404).end("not found"); }
    if (running >= (opts.maxJobs ?? MAX_JOBS) || (job.speech && listening)) return res.writeHead(503, { "retry-after": "2" }).end("busy");
    running++;
    if (job.speech) listening = true;
    try {
      const body = await job.run(opts);
      res.writeHead(200, { "content-type": job.type, "content-length": body.length }).end(body);
    } catch (e) {
      console.error(JSON.stringify({ msg: "工具箱任务失败", tool: url.pathname, key: url.searchParams.get("key"), err: String(e?.message ?? e) }));
      res.writeHead(422).end("cannot decode");
    } finally {
      running--;
      if (job.speech) listening = false;
    }
  });
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const server = createApp().listen(PORT, () => console.log(JSON.stringify({ msg: "toolbox 已启动", port: PORT, root: ROOT })));
  const stop = () => server.close(() => process.exit(0));
  process.on("SIGTERM", stop);
  process.on("SIGINT", stop);
}

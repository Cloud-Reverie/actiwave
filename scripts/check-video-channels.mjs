#!/usr/bin/env node
/**
 * 新视频模型的真实渠道核对(ADR-078):上线前由人在自己的电脑上跑,每一项是一次真实的付费生成。
 *
 * 发请求用的是和线上同一份代码:@actiwave/generation 的 createVideoGenerator(适配器)与
 * degradeVideoRequest(按能力表规范化请求),不是另写的一套请求。它核对的是适配器这一层:
 * 渠道收不收、只用提示词能不能出片、出片的画面比例、渠道回报的用量、从提交到出片要多久,
 * 以及 AICloud 能不能穿过 Cloudflare 取到图(首帧用例的图就是生产上的公网地址)。
 * 核对不到的是生产上的整条链路(排队、agent、结算入账):上线后在后台配好渠道与价格,再在生产上跑一遍。
 *
 * 用法(仓库根,先 pnpm install && pnpm --filter @actiwave/generation build):
 *   AICLOUD_API_KEY=... MINIMAX_API_KEY=... node scripts/check-video-channels.mjs \
 *     --first=https://actiwave.ai/api/files/<首帧图的 key> --last=https://actiwave.ai/api/files/<尾帧图的 key> \
 *     [--only=seedance-text,h3-text] [--out=packages/generation/fixtures/video-channels] [--timeout-min=15] \
 *     [--minimax-base=<和后台渠道里一致的地址>] --yes
 *   不带 --yes 只列出要跑的项,不发请求。密钥只从环境变量读,不写进任何输出和文件;
 *   建议从密码库直接注入环境变量(不要写进 shell 历史)。
 *
 * 输出:每一项一份 JSON 样本(渠道原样返回的查询结果,视频地址去掉签名参数,不含密钥),
 *   写到 --out 目录;结算测试(apps/server/src/modules/llm/video-usage-fixtures.test.ts)对着这些样本跑。
 *   最后打印一张表:状态、用时、画面宽高与比例、用量、降级记录。
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(fileURLToPath(import.meta.url), "..", "..");
const gen = await import(join(ROOT, "packages/generation/dist/index.js")).catch(() => {
  console.error("找不到 packages/generation/dist:先在仓库根执行 pnpm install && pnpm --filter @actiwave/generation build");
  process.exit(2);
});

const SEEDANCE = "doubao-seedance-2-5-260628";
const H3 = "MiniMax-H3";
const HAILUO = "MiniMax-Hailuo-2.3";

/**
 * 核对清单(方案「分期实施与工作量」第 0 期):Seedance 2.5 与 H3 各跑只用提示词、带首帧、带首尾帧;
 * 海螺 2.3 跑一次只用提示词。第 2A 期接通多张参考图后补两项(只带参考图;首尾帧和参考图都接了、选参考图)。
 */
const CASES = [
  { id: "seedance-text", provider: "aicloud", model: SEEDANCE, images: [], durationSec: 5, resolution: "720p" },
  { id: "seedance-first", provider: "aicloud", model: SEEDANCE, images: ["first"], durationSec: 5, resolution: "720p" },
  { id: "seedance-first-last", provider: "aicloud", model: SEEDANCE, images: ["first", "last"], durationSec: 5, resolution: "720p" },
  { id: "h3-text", provider: "aicloud", model: H3, images: [], durationSec: 6, resolution: "768P" },
  { id: "h3-first", provider: "aicloud", model: H3, images: ["first"], durationSec: 6, resolution: "768P" },
  { id: "h3-first-last", provider: "aicloud", model: H3, images: ["first", "last"], durationSec: 6, resolution: "768P" },
  { id: "hailuo23-text", provider: "minimax", model: HAILUO, images: [], durationSec: 6, resolution: "768p" },
];
const PROMPT = "清晨的海面，一艘小船缓缓驶过，镜头缓慢向前推进，海浪轻拍船身，光线柔和。";

const args = Object.fromEntries(process.argv.slice(2).map((a) => {
  const [k, ...v] = a.replace(/^--/, "").split("=");
  return [k, v.length ? v.join("=") : true];
}));
const only = typeof args.only === "string" ? new Set(args.only.split(",")) : null;
const outDir = resolve(ROOT, typeof args.out === "string" ? args.out : "packages/generation/fixtures/video-channels");
const timeoutMs = Number(args["timeout-min"] ?? 15) * 60_000;
const pollMs = Number(args["poll-sec"] ?? 10) * 1000;
// 渠道地址:缺省用适配器自己的缺省(和后台渠道里填的应当一致);与后台不同时用这两个参数改
const aicloudBase = typeof args["aicloud-base"] === "string" ? args["aicloud-base"] : undefined;
const minimaxBase = typeof args["minimax-base"] === "string" ? args["minimax-base"] : undefined;
const secrets = [process.env.AICLOUD_API_KEY, process.env.MINIMAX_API_KEY].filter((s) => typeof s === "string" && s.length >= 4);

/** 任何输出都先过这一道:密钥原文换成 ***(报错信息里可能带着请求头或回显) */
function mask(text) {
  let out = String(text);
  for (const s of secrets) out = out.split(s).join("***");
  return out.replace(/Bearer\s+[A-Za-z0-9._\-]+/g, "Bearer ***");
}
const say = (...parts) => console.log(mask(parts.join(" ")));
const fail = (msg) => { console.error(mask(msg)); process.exit(2); };

for (const key of ["first", "last"]) {
  const url = args[key];
  if (url !== undefined && (typeof url !== "string" || !url.startsWith("https://"))) fail(`--${key} 要是公网 https 图片地址(AICloud 不收 data URL 和内网地址)`);
}
const selected = CASES.filter((c) => (!only || only.has(c.id)) && c.images.every((k) => typeof args[k] === "string"));
const skipped = CASES.filter((c) => (!only || only.has(c.id)) && !selected.includes(c));
if (!selected.length) fail("没有可跑的项:带图的项要给 --first / --last,或用 --only 选只用提示词的项");

say(`要跑 ${selected.length} 项,每项是一次真实的付费生成:`);
for (const c of selected) say(`  ${c.id.padEnd(20)} ${c.model} ${c.durationSec}s ${c.resolution} 图:${c.images.join("+") || "无"}`);
for (const c of skipped) say(`  跳过 ${c.id}(缺 --${c.images.find((k) => typeof args[k] !== "string")})`);
if (!args.yes) { say("\n加 --yes 才会真正提交。"); process.exit(0); }
for (const c of selected) {
  const env = c.provider === "aicloud" ? "AICLOUD_API_KEY" : "MINIMAX_API_KEY";
  if (!process.env[env]) fail(`缺少环境变量 ${env}(${c.id} 要用)`);
}

/** 渠道返回原样记下来做样本:只截查询与提交的响应,下载视频不经过这里 */
const realFetch = globalThis.fetch;
let captured = [];
globalThis.fetch = async (url, init) => {
  const res = await realFetch(url, init);
  const text = await res.clone().text();
  captured.push({ method: init?.method ?? "GET", path: new URL(String(url)).pathname, status: res.status, body: text });
  return res;
};

/** 样本里的地址去掉签名参数(几小时后就失效,也不该进仓库) */
function redact(value) {
  // 绝对地址和根相对路径(AICloud 有时只给 /path?签名)都去掉查询串
  if (typeof value === "string" && /^(https?:\/\/|\/)[^\s]*\?/.test(value)) return `${value.slice(0, value.indexOf("?"))}?<签名参数已去掉>`;
  if (Array.isArray(value)) return value.map(redact);
  if (value && typeof value === "object") return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, redact(v)]));
  return value;
}
const parseBody = (text) => { try { return JSON.parse(text); } catch { return text; } };

/** MP4 里视频轨的宽高(tkhd 的 16.16 定点数);只读盒子头,不依赖 ffprobe */
function mp4Size(buf) {
  const containers = new Set(["moov", "trak", "mdia", "minf", "stbl", "edts"]);
  let found = null;
  const walk = (start, end) => {
    let p = start;
    while (p + 8 <= end && !found) {
      let size = buf.readUInt32BE(p);
      const type = buf.toString("latin1", p + 4, p + 8);
      let header = 8;
      if (size === 1) { size = Number(buf.readBigUInt64BE(p + 8)); header = 16; }
      if (size === 0) size = end - p;
      if (size < header || p + size > end) return;
      if (type === "tkhd") {
        const version = buf[p + header];
        const off = p + header + (version === 1 ? 88 : 76);
        const w = buf.readUInt32BE(off) / 65536, h = buf.readUInt32BE(off + 4) / 65536;
        if (w > 0 && h > 0) found = { width: Math.round(w), height: Math.round(h) };
      } else if (containers.has(type)) walk(p + header, p + size);
      p += size;
    }
  };
  walk(0, buf.length);
  return found;
}
const ratioOf = ({ width, height }) => {
  const r = width / height;
  const named = [["16:9", 16 / 9], ["9:16", 9 / 16], ["4:3", 4 / 3], ["3:4", 3 / 4], ["1:1", 1], ["21:9", 21 / 9], ["3:2", 1.5], ["2:3", 2 / 3]];
  const hit = named.find(([, v]) => Math.abs(v - r) / v < 0.02);
  return hit ? hit[0] : r.toFixed(3);
};

mkdirSync(outDir, { recursive: true });
const results = [];
for (const c of selected) {
  captured = [];
  const started = Date.now();
  const row = { id: c.id, model: c.model, status: "failed", elapsedSec: 0 };
  try {
    const generator = c.provider === "aicloud"
      ? gen.createVideoGenerator("aicloud", { apiKey: process.env.AICLOUD_API_KEY, baseUrl: aicloudBase, model: c.model })
      : gen.createVideoGenerator("minimax", { apiKey: process.env.MINIMAX_API_KEY, baseUrl: minimaxBase, model: c.model });
    const caps = generator.capabilities();
    const degraded = gen.degradeVideoRequest({
      prompt: PROMPT, durationSec: c.durationSec, resolution: c.resolution,
      firstFrameImage: c.images.includes("first") ? args.first : undefined,
      lastFrameImage: c.images.includes("last") ? args.last : undefined,
    }, caps, { model: c.model });
    row.degradations = degraded.degradations;
    if (degraded.fatal) throw new Error(`能力表判为不能提交:${degraded.fatal}`);
    const { taskId } = await generator.submit(degraded.request);
    say(`[${c.id}] 已提交,等待出片…`);
    let status;
    for (;;) {
      await new Promise((r) => setTimeout(r, pollMs));
      status = await generator.query(taskId);
      if (status.status !== "processing") break;
      if (Date.now() - started > timeoutMs) throw new Error(`超过 ${timeoutMs / 60_000} 分钟还没出片`);
    }
    row.elapsedSec = Math.round((Date.now() - started) / 1000);
    row.status = status.status;
    row.usage = status.usage ?? null;
    if (status.status === "failed") row.error = status.error;
    if (status.videoUrl) {
      const video = Buffer.from(await (await realFetch(status.videoUrl)).arrayBuffer());
      const size = mp4Size(video);
      if (size) row.video = { ...size, ratio: ratioOf(size), bytes: video.length };
    }
    writeFileSync(join(outDir, `${c.id}.json`), `${JSON.stringify(redact({
      case: c.id, provider: c.provider, model: c.model, capturedAt: new Date().toISOString(),
      request: { durationSec: degraded.request.durationSec, resolution: degraded.request.resolution, ratio: degraded.request.ratio ?? null,
        images: c.images, generateAudio: degraded.request.generateAudio ?? false },
      elapsedSec: row.elapsedSec, video: row.video ?? null,
      responses: captured.map((r) => ({ ...r, body: parseBody(r.body) })),
    }), null, 2)}\n`);
  } catch (error) {
    row.elapsedSec = Math.round((Date.now() - started) / 1000);
    row.error = error instanceof Error ? error.message : String(error);
  }
  results.push(row);
  say(`[${c.id}] ${row.status} ${row.elapsedSec}s ${row.video ? `${row.video.width}x${row.video.height} (${row.video.ratio})` : ""} ${row.error ?? ""}`);
}

say("\n结果:");
for (const r of results) {
  say([r.id.padEnd(20), r.status.padEnd(9), `${r.elapsedSec}s`.padEnd(6),
    r.video ? `${r.video.width}x${r.video.height} ${r.video.ratio}` : "-",
    r.usage ? `用量 ${JSON.stringify(r.usage)}` : "无用量",
    r.degradations?.length ? `降级 ${r.degradations.map((d) => d.field).join(",")}` : "",
    r.error ?? ""].join("  "));
}
say(`\n样本写在 ${outDir}(不含密钥,视频地址已去掉签名)。把结果贴给线程,把能力表按实测改对;样本可以提交进仓库。`);
process.exit(results.every((r) => r.status === "succeeded") ? 0 : 1);

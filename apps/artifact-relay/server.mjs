// 产物下载中转(P-136):有的渠道(MiniMax-H3-Image)把成图放在国内对象存储上,美国的生产服务器跨境连不上,
// 放在离国内近的机器(新加坡)上替 agent 代下,原样传回。它不进生产 compose,单独部署在那台机器上(见 README)。
// 接口:POST /fetch,Authorization: Bearer <RELAY_TOKEN>,请求体 {"url":"https://..."}
//        → 上游的状态码、content-type 和字节原样返回,带 x-relay-upstream: 1(403 等过期状态也一样,agent 据此判断)
//        → 中转自己的错误(鉴权、域名不在名单、太大、太忙、上游连不上)带 x-relay-error,agent 收到就退回直连
//      GET /health → 200 ok
// 只放行 RELAY_ALLOWED_HOSTS 里的域名(".example.com" = 它和它的子域),只走 https,不跟随跳转。
// 地址带签名,日志里只记域名、状态、字节数和耗时。
import { createServer } from "node:http";
import { createHash, timingSafeEqual } from "node:crypto";
import { once } from "node:events";

const PORT = Number(process.env.PORT ?? 8080);
const TOKEN = process.env.RELAY_TOKEN ?? "";
const HOSTS = parseHosts(process.env.RELAY_ALLOWED_HOSTS ?? "");
const MAX_BYTES = Number(process.env.RELAY_MAX_BYTES ?? 300 * 1024 * 1024);
const MAX_JOBS = Number(process.env.RELAY_MAX_JOBS ?? 8);
const TIMEOUT_MS = Number(process.env.RELAY_TIMEOUT_MS ?? 5 * 60_000);
const ATTEMPTS = Number(process.env.RELAY_ATTEMPTS ?? 3);

/** "a.com, .b.cn" → ["a.com", ".b.cn"] */
export function parseHosts(text) {
  return String(text).split(",").map((s) => s.trim().toLowerCase()).filter(Boolean);
}

/** 精确域名,或以点开头的后缀(它本身和所有子域) */
export function hostAllowed(host, patterns) {
  const h = String(host).toLowerCase().replace(/\.$/, "");
  return patterns.some((p) => (p.startsWith(".") ? h === p.slice(1) || h.endsWith(p) : h === p));
}

/** 只放行名单里的 https 地址;不带账号密码 */
export function targetOf(raw, { hosts, allowHttp = false }) {
  if (typeof raw !== "string" || raw.length > 8192) return null;
  let url;
  try { url = new URL(raw); } catch { return null; }
  if (url.protocol !== "https:" && !(allowHttp && url.protocol === "http:")) return null;
  if (url.username || url.password) return null;
  return hostAllowed(url.hostname, hosts) ? url : null;
}

function tokenOk(header, token) {
  const m = /^Bearer (.+)$/.exec(header ?? "");
  if (!token || !m) return false;
  const digest = (s) => createHash("sha256").update(s).digest();
  return timingSafeEqual(digest(m[1]), digest(token));
}

async function readJson(req, limit = 16 * 1024) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > limit) throw new Error("请求体过大");
    chunks.push(chunk);
  }
  return JSON.parse(Buffer.concat(chunks).toString("utf8"));
}

/** 网络错误(建连抖动、被重置)重试;拿到响应就返回,不管状态码 */
async function fetchUpstream(url, signal, attempts, fetchImpl) {
  let last;
  for (let i = 0; i < attempts; i++) {
    try {
      return await fetchImpl(url, { redirect: "manual", signal });
    } catch (error) {
      if (signal.aborted) throw error;
      last = error;
      await new Promise((r) => setTimeout(r, 300 * (i + 1)));
    }
  }
  throw last;
}

const log = (entry) => console.log(JSON.stringify({ time: new Date().toISOString(), ...entry }));

export function createApp(opts = {}) {
  const token = opts.token ?? TOKEN;
  const hosts = opts.hosts ?? HOSTS;
  const allowHttp = opts.allowHttp ?? false;
  const maxBytes = opts.maxBytes ?? MAX_BYTES;
  const maxJobs = opts.maxJobs ?? MAX_JOBS;
  const timeoutMs = opts.timeoutMs ?? TIMEOUT_MS;
  const attempts = opts.attempts ?? ATTEMPTS;
  const fetchImpl = opts.fetch ?? fetch;
  let running = 0;

  return createServer(async (req, res) => {
    const path = new URL(req.url ?? "/", "http://relay").pathname;
    if (req.method === "GET" && path === "/health") return res.writeHead(200).end("ok");
    if (req.method !== "POST" || path !== "/fetch") return res.writeHead(404).end();
    const fail = (status, code, extra = {}) => {
      log({ msg: "中转拒绝或失败", status, code, ...extra });
      res.writeHead(status, { "x-relay-error": code, "content-type": "text/plain; charset=utf-8" }).end(code);
    };
    if (!tokenOk(req.headers.authorization, token)) return fail(401, "unauthorized");
    let body;
    try { body = await readJson(req); } catch { return fail(400, "bad-body"); }
    const target = targetOf(body?.url, { hosts, allowHttp });
    if (!target) return fail(400, "host-not-allowed");
    if (running >= maxJobs) return fail(503, "busy");
    running++;
    const started = Date.now();
    const abort = new AbortController();
    const timer = setTimeout(() => abort.abort(new Error("timeout")), timeoutMs);
    res.on("close", () => { if (!res.writableFinished) abort.abort(new Error("client-gone")); });
    try {
      const upstream = await fetchUpstream(target, abort.signal, attempts, fetchImpl);
      if (upstream.status >= 300 && upstream.status < 400) {
        await upstream.body?.cancel().catch(() => undefined);
        return fail(502, "redirect", { host: target.hostname, upstream: upstream.status });
      }
      const length = Number(upstream.headers.get("content-length") ?? 0);
      if (length > maxBytes) {
        await upstream.body?.cancel().catch(() => undefined);
        return fail(413, "too-large", { host: target.hostname, bytes: length });
      }
      const headers = { "x-relay-upstream": "1", "content-type": upstream.headers.get("content-type") ?? "application/octet-stream" };
      if (length > 0) headers["content-length"] = String(length);
      res.writeHead(upstream.status, headers);
      let sent = 0;
      if (upstream.body) {
        for await (const chunk of upstream.body) {
          sent += chunk.byteLength;
          if (sent > maxBytes) throw new Error("too-large");
          if (!res.write(chunk)) await once(res, "drain");
        }
      }
      res.end();
      log({ msg: "已中转", host: target.hostname, status: upstream.status, bytes: sent, ms: Date.now() - started });
    } catch (error) {
      const reason = error?.cause?.code ?? error?.message ?? String(error);
      if (!res.headersSent) fail(502, "upstream-unreachable", { host: target.hostname, reason, ms: Date.now() - started });
      else {
        log({ msg: "中转中途失败", host: target.hostname, reason, ms: Date.now() - started });
        res.destroy();
      }
    } finally {
      clearTimeout(timer);
      running--;
    }
  });
}

if (import.meta.url === `file://${process.argv[1]}`) {
  if (!TOKEN || HOSTS.length === 0) {
    console.error("需要环境变量 RELAY_TOKEN 和 RELAY_ALLOWED_HOSTS");
    process.exit(1);
  }
  const server = createApp().listen(PORT, () => log({ msg: "产物下载中转已启动", port: PORT, hosts: HOSTS }));
  const stop = () => server.close(() => process.exit(0));
  process.on("SIGTERM", stop);
  process.on("SIGINT", stop);
}

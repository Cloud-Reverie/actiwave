import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { createApp, hostAllowed, parseHosts, targetOf } from "./server.mjs";

const TOKEN = "test-token";
let upstream, base;
const listen = (server) => new Promise((ok) => server.listen(0, "127.0.0.1", () => ok(`http://127.0.0.1:${server.address().port}`)));

before(async () => {
  upstream = createServer((req, res) => {
    if (req.url === "/img.jpg") return res.writeHead(200, { "content-type": "image/jpeg" }).end(Buffer.from([0xff, 0xd8, 0xff, 0xd9]));
    if (req.url === "/expired") return res.writeHead(403, { "content-type": "application/xml" }).end("<Error/>");
    if (req.url === "/moved") return res.writeHead(302, { location: "http://127.0.0.1:1/elsewhere" }).end();
    if (req.url === "/big") return res.writeHead(200, { "content-length": "100" }).end("x".repeat(100));
    res.writeHead(404).end();
  });
  base = await listen(upstream);
});
after(() => upstream.close());

async function withRelay(opts, run) {
  const relay = createApp({ token: TOKEN, hosts: ["127.0.0.1"], allowHttp: true, attempts: 2, ...opts });
  const origin = await listen(relay);
  try { await run((url, token = TOKEN) => fetch(`${origin}/fetch`, {
    method: "POST", headers: { authorization: `Bearer ${token}`, "content-type": "application/json" }, body: JSON.stringify({ url }),
  }), origin); } finally { relay.close(); }
}

test("域名名单:点开头是后缀匹配,不会被相似域名骗过", () => {
  const hosts = parseHosts(" .sensecoreapi-oss.cn , cdn.example.com ");
  assert.deepEqual(hosts, [".sensecoreapi-oss.cn", "cdn.example.com"]);
  assert.ok(hostAllowed("x2v-artifact.aoss.cn-yc-01.sensecoreapi-oss.cn", hosts));
  assert.ok(hostAllowed("sensecoreapi-oss.cn", hosts));
  assert.ok(hostAllowed("CDN.example.com.", hosts));
  assert.ok(!hostAllowed("evilsensecoreapi-oss.cn", hosts));
  assert.ok(!hostAllowed("a.cdn.example.com", hosts));
  assert.equal(targetOf("http://x.sensecoreapi-oss.cn/a", { hosts }), null);
  assert.equal(targetOf("https://u:p@x.sensecoreapi-oss.cn/a", { hosts }), null);
  assert.equal(targetOf("not a url", { hosts }), null);
  assert.equal(targetOf("https://x.sensecoreapi-oss.cn/a?sig=1", { hosts })?.hostname, "x.sensecoreapi-oss.cn");
});

test("健康检查;没带令牌或令牌不对一律 401", async () => {
  await withRelay({}, async (relay, origin) => {
    assert.equal((await fetch(`${origin}/health`)).status, 200);
    const wrong = await relay(`${base}/img.jpg`, "nope");
    assert.equal(wrong.status, 401);
    assert.equal(wrong.headers.get("x-relay-error"), "unauthorized");
    assert.equal((await fetch(`${origin}/fetch`, { method: "POST", body: "{}" })).status, 401);
    assert.equal((await fetch(`${origin}/fetch`)).status, 404);
  });
});

test("名单外的域名不代下", async () => {
  await withRelay({ hosts: ["only.example.com"] }, async (relay) => {
    const res = await relay(`${base}/img.jpg`);
    assert.equal(res.status, 400);
    assert.equal(res.headers.get("x-relay-error"), "host-not-allowed");
  });
});

test("代下成功:字节和类型原样传回,标明来自上游", async () => {
  await withRelay({}, async (relay) => {
    const res = await relay(`${base}/img.jpg`);
    assert.equal(res.status, 200);
    assert.equal(res.headers.get("x-relay-upstream"), "1");
    assert.equal(res.headers.get("content-type"), "image/jpeg");
    assert.deepEqual([...new Uint8Array(await res.arrayBuffer())], [0xff, 0xd8, 0xff, 0xd9]);
  });
});

test("上游的 403(签名过期)原样传回,不当成中转错误", async () => {
  await withRelay({}, async (relay) => {
    const res = await relay(`${base}/expired`);
    assert.equal(res.status, 403);
    assert.equal(res.headers.get("x-relay-upstream"), "1");
    assert.equal(res.headers.get("x-relay-error"), null);
  });
});

test("不跟随跳转;超过大小上限不传", async () => {
  await withRelay({ maxBytes: 10 }, async (relay) => {
    const moved = await relay(`${base}/moved`);
    assert.equal(moved.status, 502);
    assert.equal(moved.headers.get("x-relay-error"), "redirect");
    const big = await relay(`${base}/big`);
    assert.equal(big.status, 413);
    assert.equal(big.headers.get("x-relay-error"), "too-large");
  });
});

test("建连失败先重试,还不行报 upstream-unreachable", async () => {
  let calls = 0;
  const flaky = async (url, init) => {
    calls++;
    if (calls === 1) throw new TypeError("fetch failed", { cause: { code: "UND_ERR_CONNECT_TIMEOUT" } });
    return fetch(url, init);
  };
  await withRelay({ fetch: flaky }, async (relay) => {
    const res = await relay(`${base}/img.jpg`);
    assert.equal(res.status, 200);
    assert.equal(calls, 2);
  });
  const down = async () => { throw new TypeError("fetch failed", { cause: { code: "ECONNRESET" } }); };
  await withRelay({ fetch: down }, async (relay) => {
    const res = await relay(`${base}/img.jpg`);
    assert.equal(res.status, 502);
    assert.equal(res.headers.get("x-relay-error"), "upstream-unreachable");
  });
});

test("同时在途超过上限时回 503", async () => {
  await withRelay({ maxJobs: 0 }, async (relay) => {
    const res = await relay(`${base}/img.jpg`);
    assert.equal(res.status, 503);
    assert.equal(res.headers.get("x-relay-error"), "busy");
  });
});

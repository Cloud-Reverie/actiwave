import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ARTIFACT_DOWNLOAD_LIMITS, createArtifactDownloader, hostMatches, relayFromEnv } from './artifact-download';

let server: Server;
let base = '';
let hits: string[] = [];

beforeAll(async () => {
  server = createServer((req, res) => {
    hits.push(req.url ?? '');
    if (req.url === '/image.jpg') {
      res.writeHead(200, { 'content-type': 'image/jpeg; charset=binary' });
      res.end(Buffer.from([0xff, 0xd8, 0xff, 0xd9]));
    } else if (req.url === '/expired') {
      res.writeHead(403, { 'content-type': 'application/xml' });
      res.end('<Error><Code>AccessDenied</Code></Error>');
    } else if (req.url === '/slow-headers') {
      setTimeout(() => { res.writeHead(200); res.end('late'); }, 1_000);
    } else if (req.url === '/trickle') {
      res.writeHead(200, { 'content-type': 'image/png' });
      const timer = setInterval(() => res.write('x'), 50);
      res.on('close', () => clearInterval(timer));
    } else {
      res.writeHead(404); res.end();
    }
  });
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

afterAll(async () => {
  server.closeAllConnections();
  await new Promise<void>(resolve => server.close(() => resolve()));
});

describe('产物下载', () => {
  it('生产限时:建连 60 秒,等待 120 秒,整次 10 分钟(队列任务 15 分钟过期之内)', () => {
    expect(ARTIFACT_DOWNLOAD_LIMITS).toEqual({ connectMs: 60_000, idleMs: 120_000, totalMs: 600_000 });
    expect(ARTIFACT_DOWNLOAD_LIMITS.totalMs).toBeLessThan(15 * 60_000);
  });

  it('取回字节和去掉参数的 MIME', async () => {
    const download = createArtifactDownloader();
    const result = await download(`${base}/image.jpg`, new AbortController().signal);
    expect(result).toEqual({ ok: true, body: new Uint8Array([0xff, 0xd8, 0xff, 0xd9]), mime: 'image/jpeg' });
  });

  it('语音的 data URL 照常读取', async () => {
    const download = createArtifactDownloader();
    const result = await download('data:audio/mpeg;base64,SUQz', new AbortController().signal);
    expect(result).toEqual({ ok: true, body: new Uint8Array([0x49, 0x44, 0x33]), mime: 'audio/mpeg' });
  });

  it('非 2xx 交回状态码,由执行层判断是否过期', async () => {
    const download = createArtifactDownloader();
    expect(await download(`${base}/expired`, new AbortController().signal)).toEqual({ ok: false, status: 403 });
  });

  it('连不上时报出底层错误码', async () => {
    const closed = createServer();
    await new Promise<void>(resolve => closed.listen(0, '127.0.0.1', resolve));
    const port = (closed.address() as AddressInfo).port;
    await new Promise<void>(resolve => closed.close(() => resolve()));
    const download = createArtifactDownloader();
    await expect(download(`http://127.0.0.1:${port}/x`, new AbortController().signal)).rejects.toThrow('产物下载失败(ECONNREFUSED)');
  });

  it('响应头迟迟不来按等待超时报错', async () => {
    const download = createArtifactDownloader({ connectMs: 1_000, idleMs: 200, totalMs: 5_000 });
    await expect(download(`${base}/slow-headers`, new AbortController().signal)).rejects.toThrow('UND_ERR_HEADERS_TIMEOUT');
  });

  it('数据一直在来但超过整次时长就停', async () => {
    const download = createArtifactDownloader({ connectMs: 1_000, idleMs: 1_000, totalMs: 300 });
    await expect(download(`${base}/trickle`, new AbortController().signal)).rejects.toThrow('产物下载失败(超过 0.3 秒)');
  });

  it('外部中止(租约失效)原样抛出', async () => {
    const download = createArtifactDownloader();
    const abort = new AbortController();
    const reason = new Error('执行租约已失效');
    setTimeout(() => abort.abort(reason), 100);
    await expect(download(`${base}/trickle`, abort.signal)).rejects.toBe(reason);
  });
});

/** 一个刚关掉、没人监听的本地端口 */
async function closedPort() {
  const probe = createServer();
  await new Promise<void>(resolve => probe.listen(0, '127.0.0.1', resolve));
  const port = (probe.address() as AddressInfo).port;
  await new Promise<void>(resolve => probe.close(() => resolve()));
  return port;
}

/** 假中转:记下收到的请求;按 mode 回上游字节、上游 403 或中转自己的错误 */
async function fakeRelay(mode: 'ok' | 'expired' | 'error') {
  const seen: { auth?: string; url?: string }[] = [];
  const relay = createServer(async (req, res) => {
    let body = '';
    for await (const chunk of req) body += chunk;
    seen.push({ auth: req.headers.authorization, url: JSON.parse(body).url });
    if (mode === 'ok') res.writeHead(200, { 'x-relay-upstream': '1', 'content-type': 'image/jpeg' }).end(Buffer.from([1, 2, 3]));
    else if (mode === 'expired') res.writeHead(403, { 'x-relay-upstream': '1' }).end('<Error/>');
    else res.writeHead(502, { 'x-relay-error': 'upstream-unreachable' }).end('upstream-unreachable');
  });
  await new Promise<void>(resolve => relay.listen(0, '127.0.0.1', resolve));
  return { seen, url: `http://127.0.0.1:${(relay.address() as AddressInfo).port}`, close: () => relay.close() };
}

describe('产物下载中转', () => {
  it('三项环境变量齐了才启用;域名名单按后缀匹配', () => {
    expect(relayFromEnv({})).toBeUndefined();
    expect(relayFromEnv({ ARTIFACT_RELAY_URL: 'https://r.example', ARTIFACT_RELAY_TOKEN: 't' })).toBeUndefined();
    expect(relayFromEnv({ ARTIFACT_RELAY_URL: 'https://r.example/', ARTIFACT_RELAY_TOKEN: ' t ', ARTIFACT_RELAY_HOSTS: ' .Sensecoreapi-oss.cn ,a.com' }))
      .toEqual({ url: 'https://r.example', token: 't', hosts: ['.sensecoreapi-oss.cn', 'a.com'] });
    expect(hostMatches('x2v-artifact.aoss.cn-yc-01.sensecoreapi-oss.cn', ['.sensecoreapi-oss.cn'])).toBe(true);
    expect(hostMatches('evilsensecoreapi-oss.cn', ['.sensecoreapi-oss.cn'])).toBe(false);
  });

  it('名单里的 https 地址交给中转,带令牌,不直连', async () => {
    const relay = await fakeRelay('ok');
    try {
      const download = createArtifactDownloader(undefined, { url: relay.url, token: 'secret', hosts: ['.example-oss.cn'] });
      const result = await download('https://img.example-oss.cn/a.jpg?sig=1', new AbortController().signal);
      expect(result).toEqual({ ok: true, body: new Uint8Array([1, 2, 3]), mime: 'image/jpeg' });
      expect(relay.seen).toEqual([{ auth: 'Bearer secret', url: 'https://img.example-oss.cn/a.jpg?sig=1' }]);
    } finally { relay.close(); }
  });

  it('中转传回上游的 403 就按过期处理,不再直连', async () => {
    const relay = await fakeRelay('expired');
    try {
      const download = createArtifactDownloader(undefined, { url: relay.url, token: 't', hosts: ['.example-oss.cn'] });
      expect(await download('https://img.example-oss.cn/a.jpg', new AbortController().signal)).toEqual({ ok: false, status: 403 });
    } finally { relay.close(); }
  });

  it('中转自己出错或连不上时退回直连', async () => {
    // 中转只接 https 地址,本地没有 https 服务:直连一个关着的 https 端口,报 ECONNREFUSED 就说明中转报错后确实去直连了
    // (若把中转的 502 当结果,会得到 { ok: false, status: 502 } 而不是抛错)
    const port = await closedPort();
    const relay = await fakeRelay('error');
    try {
      const download = createArtifactDownloader(undefined, { url: relay.url, token: 't', hosts: ['127.0.0.1'] });
      await expect(download(`https://127.0.0.1:${port}/a.jpg`, new AbortController().signal)).rejects.toThrow('产物下载失败(ECONNREFUSED)');
      expect(relay.seen).toHaveLength(1);
    } finally { relay.close(); }
    const unreachable = createArtifactDownloader(undefined, { url: `http://127.0.0.1:${await closedPort()}`, token: 't', hosts: ['127.0.0.1'] });
    await expect(unreachable(`https://127.0.0.1:${port}/a.jpg`, new AbortController().signal)).rejects.toThrow('产物下载失败(ECONNREFUSED)');
  });

  it('名单外的地址不经过中转', async () => {
    const relay = await fakeRelay('ok');
    try {
      hits = [];
      const download = createArtifactDownloader(undefined, { url: relay.url, token: 't', hosts: ['.example-oss.cn'] });
      expect((await download(`${base}/image.jpg`, new AbortController().signal)).ok).toBe(true);
      expect(relay.seen).toHaveLength(0);
      expect(hits).toEqual(['/image.jpg']);
    } finally { relay.close(); }
  });
});

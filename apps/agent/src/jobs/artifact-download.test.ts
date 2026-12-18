import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ARTIFACT_DOWNLOAD_LIMITS, createArtifactDownloader } from './artifact-download';

let server: Server;
let base = '';

beforeAll(async () => {
  server = createServer((req, res) => {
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

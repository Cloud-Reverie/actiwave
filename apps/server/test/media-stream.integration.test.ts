import { afterAll, beforeAll, expect, it, vi } from 'vitest';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import { randomUUID } from 'node:crypto';
import { open, readdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { request } from 'node:http';
import { setTimeout as delay } from 'node:timers/promises';
import { eq, sql } from 'drizzle-orm';
import { cExportJobs, cProjectVersions, cProjects } from '@actiwave/db';
import { db } from '../src/infra/db/client';
import { storage } from '../src/infra/storage';
import { createTestApp } from './app';
import { truncateUsers } from './helpers';

let app: NestFastifyApplication, base: string;
beforeAll(async () => { app = await createTestApp(); await app.listen(0, '127.0.0.1'); base = await app.getUrl(); });
afterAll(async () => { await app.close(); });

it('视频HEAD、206、416、条件请求和If-Range字节正确且不调用整文件get', async () => {
  const key = `http-${randomUUID()}.mp4`, bytes = Buffer.from('0123456789'); await storage.put(key, bytes);
  const noBuffer = vi.spyOn(storage, 'get').mockRejectedValue(new Error('大文件禁止get'));
  try {
    const get = await fetch(`${base}/api/files/${key}`); expect(get.status).toBe(200); expect(get.headers.get('content-type')).toContain('video/mp4');
    expect(get.headers.get('content-length')).toBe('10'); expect(Buffer.from(await get.arrayBuffer())).toEqual(bytes);
    const etag = get.headers.get('etag')!;
    const head = await fetch(`${base}/api/files/${key}`, { method: 'HEAD' }); expect(head.status).toBe(200); expect(head.headers.get('content-length')).toBe('10'); expect((await head.arrayBuffer()).byteLength).toBe(0);
    for (const [range, expected] of [['bytes=2-5','2345'], ['bytes=-3','789'], ['bytes=7-','789']]) {
      const res = await fetch(`${base}/api/files/${key}`, { headers: { range } }); expect(res.status).toBe(206); expect(await res.text()).toBe(expected);
    }
    const bad = await fetch(`${base}/api/files/${key}`, { headers: { range: 'bytes=20-30' } }); expect(bad.status).toBe(416); expect(bad.headers.get('content-range')).toBe('bytes */10');
    expect((await fetch(`${base}/api/files/${key}`, { headers: { range: 'bytes=0-1,3-4' } })).status).toBe(416);
    expect((await fetch(`${base}/api/files/${key}`, { headers: { 'if-none-match': `W/${etag}` } })).status).toBe(304);
    const full = await fetch(`${base}/api/files/${key}`, { headers: { range: 'bytes=0-1', 'if-range': '"different"' } }); expect(full.status).toBe(200); expect(await full.text()).toBe('0123456789');
    const partial = await fetch(`${base}/api/files/${key}`, { headers: { range: 'bytes=0-1', 'if-range': etag } }); expect(partial.status).toBe(206); expect(await partial.text()).toBe('01');
    expect(noBuffer).not.toHaveBeenCalled();
  } finally { noBuffer.mockRestore(); }
});

it('下载断线销毁文件流;中断builder上传不产生ready产物,同租约可重新交付', async () => {
  await truncateUsers();
  await db.execute(sql`delete from pgboss.job`);
  const reg = await app.inject({ method: 'POST', url: '/api/auth/register', payload: { username: `stream_${randomUUID().slice(0,8)}`, password: 'password123' } });
  const auth = { authorization: `Bearer ${reg.json().accessToken}` };
  await app.inject({ method: 'POST', url: '/api/users/me/become-creator', headers: auth });
  const created = await app.inject({ method: 'POST', url: '/api/creator/projects', headers: auth, payload: { title: '流式交付' } }); const projectId = created.json().id;
  await db.insert(cProjectVersions).values({ projectId, version: 1, bundle: { meta: { title: '流式交付' } } });
  await db.update(cProjects).set({ publishedVersion: 1 }).where(eq(cProjects.id, projectId));
  const accepted = await app.inject({ method: 'POST', url: `/api/creator/projects/${projectId}/exports`, headers: auth, payload: {} });
  const jobId = accepted.json().id;
  const builder = { authorization: `Bearer ${process.env.BUILDER_TOKEN}` };
  const claim = await app.inject({ method: 'GET', url: '/api/builder/tasks/next', headers: builder });
  const task = claim.json().task; expect(task.jobId).toBe(jobId);
  const boundary = 'stream-abort-boundary';
  const fields = Object.entries({ jobId, leaseToken: task.leaseToken, status: 'done' }).map(([name,value]) => `--${boundary}\r\nContent-Disposition: form-data; name="${name}"\r\n\r\n${value}\r\n`).join('');
  const prefix = `${fields}--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="app.zip"\r\nContent-Type: application/zip\r\n\r\n`;
  const uploading = request(`${base}/api/builder/tasks/result`, { method: 'POST', headers: { ...builder, 'content-type': `multipart/form-data; boundary=${boundary}` } });
  uploading.on('error', () => {}); uploading.write(prefix); uploading.write(Buffer.alloc(128 * 1024));
  await delay(100); uploading.destroy(); await delay(200);
  const [unfinished] = await db.select().from(cExportJobs).where(eq(cExportJobs.id, jobId));
  expect(unfinished).toMatchObject({ status: 'running', blobId: null, storageKey: null });
  const pendingKeys=[]; for await(const key of storage.listKeys()) if(key.includes(jobId)) pendingKeys.push(key); expect(pendingKeys).toEqual([]);
  const makeForm = () => { const form = new FormData(); for (const [key,value] of Object.entries({ jobId, leaseToken: task.leaseToken, status: 'done' })) form.append(key, String(value)); form.append('file', new Blob(['limit-fixture']), 'app.zip'); return form; };
  const putStream = storage.putStream.bind(storage);
  const truncated = vi.spyOn(storage, 'putStream').mockImplementationOnce(async (key, body, options) => { const meta = await putStream(key, body, options); (body as any).truncated = true; return meta; });
  try { const overflow = await fetch(`${base}/api/builder/tasks/result`, { method: 'POST', headers: builder, body: makeForm() }); expect(overflow.status).toBe(413); }
  finally { truncated.mockRestore(); }
  expect((await db.select().from(cExportJobs).where(eq(cExportJobs.id, jobId)))[0]).toMatchObject({ status: 'running', blobId: null });
  const form = new FormData(); for (const [key,value] of Object.entries({ jobId, leaseToken: task.leaseToken, status: 'done' })) form.append(key, String(value));
  form.append('file', new Blob(['complete-zip']), 'app.zip');
  const done = await fetch(`${base}/api/builder/tasks/result`, { method: 'POST', headers: builder, body: form }); expect(done.status).toBe(200);
  const { storageKey } = await done.json() as { storageKey: string };
  const streamSpy = vi.spyOn(storage, 'readStream');
  const response = await fetch(`${base}/api/files/${storageKey}`); await response.body!.cancel();
  await delay(50); expect(streamSpy.mock.results.at(-1)!.value.destroyed).toBe(true); streamSpy.mockRestore();
});

it.runIf(process.env.RUN_LARGE_MEDIA_TEST === '1')('1GiB文件五路背压下载额外RSS小于256MiB', async () => {
  const key = `benchmark-${randomUUID()}.mp4`, path = join(process.env.STORAGE_DIR!, key), size = 1024 ** 3;
  const file = await open(path, 'wx'); await file.truncate(size); await file.write(Buffer.from('ActiWave'), 0, 8, size - 8); await file.close();
  const baseline = process.memoryUsage().rss; let peak = baseline;
  const started = Date.now(), timer = setInterval(() => { peak = Math.max(peak, process.memoryUsage().rss); }, 10);
  try {
    const counts = await Promise.all(Array.from({ length: 5 }, async () => {
      const response = await fetch(`${base}/api/files/${key}`); expect(response.status).toBe(200);
      let count = 0; for await(const chunk of response.body!) { count += chunk.length; await delay(1); } return count;
    }));
    expect(counts).toEqual(Array(5).fill(size)); expect(peak - baseline).toBeLessThan(256 * 1024 ** 2);
    const suffix = await fetch(`${base}/api/files/${key}`, { headers: { range: 'bytes=-8' } }); expect(await suffix.text()).toBe('ActiWave');
    const report = { sizeBytes: size, concurrency: 5, baselineRss: baseline, peakRss: peak, extraRss: peak - baseline, durationMs: Date.now() - started, bytesPerConnection: counts, clientsInSameProcess: true };
    console.log(JSON.stringify(report)); if (process.env.MEDIA_BENCHMARK_REPORT) await writeFile(process.env.MEDIA_BENCHMARK_REPORT, JSON.stringify(report, null, 2));
  } finally { clearInterval(timer); await storage.delete(key); }
}, 120_000);

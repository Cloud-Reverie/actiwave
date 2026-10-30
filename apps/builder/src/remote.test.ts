import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, it, vi } from 'vitest';
import { deliverResult } from './remote';

afterEach(() => vi.unstubAllGlobals());
it('成功上传的响应丢失时先核对 done,不会再次上传或提交 failed', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'aw-delivery-test-'));
  try {
    const path = join(dir, 'app.zip'); await writeFile(path, 'zip');
    const fetch = vi.fn().mockRejectedValueOnce(new Error('response lost')).mockResolvedValueOnce(new Response(JSON.stringify({ status: 'done' })));
    vi.stubGlobal('fetch', fetch);
    await deliverResult({ baseUrl: 'https://mock.local', token: 'test' },
      { jobId: 'job', projectId: 'p', version: 1, leaseToken: 'lease' }, path, { fileCount: 1, totalBytes: 3 });
    expect(fetch).toHaveBeenCalledTimes(2);
    expect(fetch.mock.calls[0]![1].body.get('status')).toBe('done');
    expect(fetch.mock.calls[1]![0]).toContain('/status?leaseToken=lease');
  } finally { await rm(dir, { recursive: true, force: true }); }
});

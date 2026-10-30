import { expect, it } from 'vitest';
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { readBackupProtection } from './backup-status';
it('区分未配置、过期、最新异机副本和失败恢复', async () => {
  const root = await mkdtemp(join(tmpdir(), 'backup-status-'));
  try {
    expect(await readBackupProtection(root)).toMatchObject({ local: 'unconfigured', offsite: 'unconfigured', restore: 'unverified' });
    const now = Date.now();
    await writeFile(join(root, 'status.json'), JSON.stringify({ local: 'ok', snapshotAt: new Date(now - 86400_001).toISOString(), lastSnapshotId: 'two', offsite: 'ok', offsiteSnapshotId: 'one', offsiteCheckedAt: new Date(now).toISOString(), configIncluded: true }));
    await writeFile(join(root, 'restore-status.json'), JSON.stringify({ status: 'failed' }));
    expect(await readBackupProtection(root, now)).toMatchObject({ local: 'stale', offsite: 'stale', restore: 'failed', configIncluded: true });
    await writeFile(join(root, 'status.json'), JSON.stringify({ local: 'ok', snapshotAt: new Date(now).toISOString(), lastSnapshotId: 'two', offsite: 'ok', offsiteSnapshotId: 'two', offsiteCheckedAt: new Date(now).toISOString() }));
    expect(await readBackupProtection(root, now)).toMatchObject({ local: 'ok', offsite: 'ok' });
  } finally { await rm(root, { recursive: true, force: true }); }
});

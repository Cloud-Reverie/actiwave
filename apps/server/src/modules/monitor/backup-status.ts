import { readFile, statfs } from 'node:fs/promises';
import { join } from 'node:path';
import { z } from 'zod';
import type { BackupProtection } from '@actiwave/api';

const statusSchema = z.object({ local: z.enum(['ok','failed']), snapshotAt: z.string().datetime().optional(),
  lastSnapshotId: z.string().optional(), configIncluded: z.boolean().optional(),
  offsite: z.enum(['ok','failed','unconfigured']).optional(), offsiteSnapshotId: z.string().optional(),
  offsiteCheckedAt: z.string().datetime().optional() });
const restoreSchema = z.object({ status: z.enum(['ok','failed']), restoredAt: z.string().datetime().optional() });
export async function readBackupProtection(directory = process.env.BACKUP_STATUS_DIR, now = Date.now()): Promise<BackupProtection> {
  const result: BackupProtection = { local: 'unconfigured', snapshotAt: null, offsite: 'unconfigured', configIncluded: false,
    restore: 'unverified', restoredAt: null, disk: 'unavailable', storageFreeBytes: null, backupFreeBytes: null };
  if (directory) {
    try {
      const state = statusSchema.parse(JSON.parse(await readFile(join(directory, 'status.json'), 'utf8')));
      result.snapshotAt = state.snapshotAt ?? null; result.configIncluded = state.configIncluded ?? false;
      result.local = state.local === 'failed' ? 'failed' : !state.snapshotAt || now - Date.parse(state.snapshotAt) > 86400_000 ? 'stale' : 'ok';
      result.offsite = state.offsite === 'ok' && (state.offsiteSnapshotId !== state.lastSnapshotId || !state.offsiteCheckedAt || now - Date.parse(state.offsiteCheckedAt) > 86400_000)
        ? 'stale' : state.offsite ?? 'unconfigured';
    } catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') result.local = 'failed'; }
    try {
      const state = restoreSchema.parse(JSON.parse(await readFile(join(directory, 'restore-status.json'), 'utf8')));
      result.restoredAt = state.restoredAt ?? null;
      result.restore = state.status === 'failed' ? 'failed' : !state.restoredAt || now - Date.parse(state.restoredAt) > 30 * 86400_000 ? 'stale' : 'ok';
    } catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') result.restore = 'failed'; }
  }
  try {
    const disk = await statfs(process.env.STORAGE_DIR ?? join(process.cwd(), '../../var/storage'));
    result.storageFreeBytes = disk.bavail * disk.bsize;
    const ratio = disk.blocks ? disk.bavail / disk.blocks : 0;
    result.disk = ratio < .15 ? 'critical' : ratio < .3 ? 'warning' : 'ok';
    if (directory) {
      const backup = await statfs(directory); result.backupFreeBytes = backup.bavail * backup.bsize;
      const ratio = backup.blocks ? backup.bavail / backup.blocks : 0;
      if (ratio < .15) result.disk = 'critical'; else if (ratio < .3 && result.disk === 'ok') result.disk = 'warning';
    }
  } catch { result.disk = 'unavailable'; }
  return result;
}

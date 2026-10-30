/** 显式维护入口。读取进程 DATABASE_URL/STORAGE_DIR,不回落开发库,不自动打开GC。 */
import { writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { createDb } from '@actiwave/db/node';
const require = createRequire(import.meta.url);
const { backfillFiles, collectFiles } = require('@actiwave/db/files');
const { createStorage } = require('@actiwave/storage');
if (!process.env.DATABASE_URL) throw new Error('必须显式配置 DATABASE_URL');
const [mode, flag, reportPath] = process.argv.slice(2);
if (!['backfill', 'gc', 'cleanup'].includes(mode) || flag !== '--apply' || !reportPath) throw new Error('用法: node scripts/file-catalog.mjs [backfill|gc|cleanup] --apply <报告路径>');
const db = createDb(process.env.DATABASE_URL, 2);
try {
  const storage = createStorage();
  const report = mode === 'backfill' ? await backfillFiles(db, storage) : mode === 'cleanup' ? { partialsRemoved: await storage.cleanupPartials() } : { deleted: await collectFiles(db, storage) };
  await writeFile(reportPath, JSON.stringify(report, null, 2));
  if (report.issues?.length) { process.stderr.write(`发现 ${report.issues.length} 项缺失或校验问题;GC保持关闭。详见报告。\n`); process.exitCode = 2; }
  else process.stdout.write(`完成,报告已保存: ${reportPath}\n`);
} finally { await db.$client.end(); }

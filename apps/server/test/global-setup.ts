import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import postgres from 'postgres';
import { drizzle } from 'drizzle-orm/postgres-js';
import { migrate } from 'drizzle-orm/postgres-js/migrator';
import { testAdminUrl } from './database-safety';
import { runContentMigrations } from '../src/content-migration';

export default async function setup() {
  // 校验在连接之前完成;随机库由当前进程独占,无需 DROP 任何已存在的库。
  const adminUrl = testAdminUrl(process.env.TEST_DATABASE_ADMIN_URL);
  const name = `actiwave_test_${randomUUID().replaceAll('-', '')}`;
  const admin = postgres(adminUrl.toString(), { max: 1 });
  const storageDir = await mkdtemp(join(tmpdir(), 'actiwave-integration-'));
  let created = false;
  let client: postgres.Sql | undefined;
  const cleanup = async () => {
    try {
      if (created) await admin`DROP DATABASE ${admin(name)} WITH (FORCE)`;
    } finally {
      await admin.end();
      await rm(storageDir, { recursive: true, force: true });
    }
  };
  try {
    await admin`CREATE DATABASE ${admin(name)}`;
    created = true;
    const url = new URL(adminUrl);
    url.pathname = `/${name}`;
    Object.assign(process.env, {
      DATABASE_URL: url.toString(), NODE_ENV: 'test', JWT_SECRET: 'test-secret',
      APP_SECRET: 'test-app-secret', BUILDER_TOKEN: 'test-builder-token',
      STORAGE_BACKEND: 'local', STORAGE_DIR: storageDir, LOG_LEVEL: 'fatal',
    });
    client = postgres(url.toString(), { max: 1 });
    await migrate(drizzle(client), {
      migrationsFolder: join(import.meta.dirname, '../../../packages/db/drizzle'),
    });
    // 和 db:migrate 一样:SQL 迁移之后跑内容迁移并写开放标记(ADR-079),否则 server 只回「正在升级」
    await runContentMigrations(client, { open: true });
    await client.end();
    client = undefined;
    return cleanup;
  } catch (err) {
    await client?.end();
    await cleanup();
    throw err;
  }
}

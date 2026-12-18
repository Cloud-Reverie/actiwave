/**
 * 迁移测试用的库:按迁移日志迁到某一条的随机测试库、结构指纹(内容迁移的各个集成测试共用)。
 */
import { randomUUID } from 'node:crypto';
import postgres from 'postgres';
import { testAdminUrl } from './database-safety';
import { migrateUpTo } from './pre-launch-db';

/** 建一个随机测试库,按迁移日志迁到 uptoIdx(不传 = 全部);fn 结束后删库 */
export async function withDatabase(uptoIdx: number | undefined, fn: (pg: postgres.Sql, url: string) => Promise<void>): Promise<void> {
  const adminUrl = testAdminUrl(process.env.TEST_DATABASE_ADMIN_URL);
  const admin = postgres(adminUrl.toString(), { max: 1 });
  const name = `actiwave_test_${randomUUID().replaceAll('-', '')}`;
  let pg: postgres.Sql | undefined;
  let created = false;
  try {
    await admin`CREATE DATABASE ${admin(name)}`;
    created = true;
    const target = new URL(adminUrl);
    target.pathname = `/${name}`;
    pg = postgres(target.toString(), { max: 1, onnotice: () => {} });
    if (uptoIdx !== undefined) await migrateUpTo(pg, uptoIdx);
    await fn(pg, target.toString());
  } finally {
    await pg?.end();
    if (created) await admin`DROP DATABASE ${admin(name)} WITH (FORCE)`;
    await admin.end();
  }
}

/** 公共 schema 的结构指纹:列、约束、索引 */
export async function structureOf(pg: postgres.Sql) {
  const columns = await pg`select table_name, column_name, data_type, is_nullable, column_default from information_schema.columns where table_schema = 'public' order by table_name, column_name`;
  const constraints = await pg`select conrelid::regclass::text as rel, conname, pg_get_constraintdef(oid) as def from pg_constraint where connamespace = 'public'::regnamespace order by rel, conname`;
  const indexes = await pg`select tablename, indexname, indexdef from pg_indexes where schemaname = 'public' order by tablename, indexname`;
  return { columns, constraints, indexes };
}

import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import postgres from 'postgres';
import { drizzle } from 'drizzle-orm/postgres-js';
import { users } from '@actiwave/db';
import { createQueue, type QueueAdapter } from '@actiwave/queue';
import { queueTransaction } from '../src/infra/db/queue-transaction';

let pg: postgres.Sql;
let queue: QueueAdapter;
const spec = { name: 'hardening.transaction.probe' };
beforeAll(async () => {
  pg = postgres(process.env.DATABASE_URL!, { max: 3 });
  queue = createQueue(process.env.DATABASE_URL!);
  await queue.start();
  await queue.ensure(spec);
});
afterAll(async () => { await queue.stop(); await pg.end(); });

describe('pg-boss v10 + postgres-js + Drizzle 同连接事务', () => {
  it('提交前对 worker 不可见,提交后业务行和 job 同时存在', async () => {
    const id = randomUUID();
    await drizzle(pg).transaction(async tx => {
      await tx.insert(users).values({ id, username: id, nickname: 'probe', passwordHash: 'not-a-login' });
      const sent = await queue.send(spec, { userId: id }, {
        id,
        db: queueTransaction(tx),
      });
      expect(sent).toBe(id);
      expect(await queue.fetch(spec)).toEqual([]);
      expect(await pg`select id from users where id = ${id}`).toHaveLength(0);
    });
    expect(await pg`select id from users where id = ${id}`).toHaveLength(1);
    const jobs = await queue.fetch(spec);
    expect(jobs).toMatchObject([{ id, data: { userId: id } }]);
    await queue.complete(spec, id);
  });

  it('回滚不留业务行或 job,不会偷偷切到全局连接池', async () => {
    const id = randomUUID();
    await expect(drizzle(pg).transaction(async tx => {
      await tx.insert(users).values({ id, username: id, nickname: 'probe', passwordHash: 'not-a-login' });
      expect(await queue.send(spec, { userId: id }, {
        id,
        db: queueTransaction(tx),
      })).toBe(id);
      throw new Error('injected rollback');
    })).rejects.toThrow('injected rollback');
    expect(await pg`select id from users where id = ${id}`).toHaveLength(0);
    expect(await pg`select id from pgboss.job where id = ${id}`).toHaveLength(0);
    expect(await queue.fetch(spec)).toEqual([]);
  });
});

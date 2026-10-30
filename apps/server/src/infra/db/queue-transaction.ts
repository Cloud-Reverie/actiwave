import { sql } from 'drizzle-orm';
import type { QueueTransaction } from '@actiwave/queue';
import type { db } from './client';

/** pg-boss 的参数化 SQL 绑定到 Drizzle 当前事务,始终经 tx.execute 发往同一连接。
 * 仅接收 pg-boss 生成的 SQL($n 为占位符);值必须作为参数绑定,禁止字符串插值。
 */
export function queueTransaction(tx: Pick<typeof db, 'execute'>): QueueTransaction {
  return {
    async executeSql(text, values) {
      const statement = sql.empty();
      let cursor = 0;
      for (const match of text.matchAll(/\$(\d+)\b/g)) {
        const index = Number(match[1]) - 1;
        if (index < 0 || index >= values.length) throw new Error('pg-boss SQL 参数缺失');
        statement.append(sql.raw(text.slice(cursor, match.index)));
        const value = values[index];
        // pg 驱动会把 undefined 当 NULL、对象编码成 JSON;Drizzle 的裸 SQL 不会。
        // 特别不能直接插入 undefined,否则 SQL chunk 消失,留下无参数的 ::int。
        const bound = value == null ? null
          : typeof value === 'object' && !(value instanceof Date) && !(value instanceof Uint8Array)
            ? JSON.stringify(value) : value;
        statement.append(sql`${bound}`);
        cursor = match.index! + match[0].length;
      }
      statement.append(sql.raw(text.slice(cursor)));
      return { rows: Array.from(await tx.execute(statement)) };
    },
  };
}

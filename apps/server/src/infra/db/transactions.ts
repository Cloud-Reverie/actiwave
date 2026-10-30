import { ConflictException } from '@nestjs/common';
import type { JobTransaction } from '@actiwave/db/jobs';
import { db } from './client';
/** 只重试整段数据库事务,调用方禁止把网络生成或文件传输放进 work。 */
export async function repeatableRead<T>(work: (tx: JobTransaction) => Promise<T>): Promise<T> {
  for (let attempt = 0; attempt < 3; attempt++) {
    try { return await db.transaction(work, { isolationLevel: 'repeatable read' }); }
    catch (error) {
      const e = error as { code?: string; cause?: { code?: string } }, code = e.code ?? e.cause?.code;
      if (!['40001','40P01'].includes(code ?? '')) throw error;
      if (attempt === 2) throw new ConflictException('作品正被其他会话修改,请稍后重试本次请求');
    }
  }
  throw new Error('unreachable');
}

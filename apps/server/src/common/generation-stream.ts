import type { FastifyReply } from 'fastify';
import { Semaphore } from './semaphore';

/** 向导与普通 skill 共用进程内总上限。连接断开不能提前释放仍在执行的任务。 */
export const generationSlots = new Semaphore(4, 30_000);

export class GenerationStream {
  private readonly abort = new AbortController();
  readonly signal = this.abort.signal;
  private heartbeat?: ReturnType<typeof setInterval>;
  private readonly close = () => {
    this.abort.abort(new Error('客户端已断开'));
    clearInterval(this.heartbeat);
  };

  constructor(private readonly reply: FastifyReply) {
    reply.raw.once('close', this.close);
    if (reply.raw.destroyed) this.close();
  }

  open(): void {
    this.signal.throwIfAborted();
    this.reply.hijack();
    this.reply.raw.setHeader('content-type', 'text/event-stream');
    this.reply.raw.setHeader('cache-control', 'no-cache');
    this.reply.raw.setHeader('connection', 'keep-alive');
    this.reply.raw.flushHeaders?.();
    this.heartbeat = setInterval(() => this.write({ type: 'ping' }), 15_000);
  }

  write(event: unknown): void {
    if (!this.signal.aborted && !this.reply.raw.destroyed && !this.reply.raw.writableEnded) {
      this.reply.raw.write(`data: ${JSON.stringify(event)}\n\n`);
    }
  }

  finish(): void {
    clearInterval(this.heartbeat);
    this.reply.raw.removeListener('close', this.close);
    if (this.reply.raw.headersSent && !this.reply.raw.destroyed && !this.reply.raw.writableEnded) {
      this.reply.raw.end();
    }
  }
}

import { EventEmitter } from 'node:events';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { FastifyReply } from 'fastify';
vi.mock('../../infra/db/client', () => ({ db: {} }));
import { WizardController } from './wizard.controller';
import type { WizardService } from './wizard.service';
import { generationSlots } from '../../common/generation-stream';

function reply() {
  const raw = Object.assign(new EventEmitter(), {
    destroyed: false, writableEnded: false, headersSent: false,
    setHeader: vi.fn(), flushHeaders: vi.fn(), write: vi.fn(), end: vi.fn(),
  });
  const res = { raw, hijack: vi.fn(), code: vi.fn(), send: vi.fn() };
  res.code.mockReturnValue(res);
  return { raw, res, asReply: res as unknown as FastifyReply };
}
const user = { id: 'u', roles: ['creator'] } as Parameters<WizardController['generate']>[0];
const input = {} as Parameters<WizardController['generate']>[1];
afterEach(() => vi.restoreAllMocks());
/** 走平台模型时的槽位(走创作者本机的不占名额,见 WizardService.slot) */
const slot = (_user: unknown, signal?: AbortSignal) => generationSlots.acquire(signal);

describe('wizard SSE lifetime', () => {
  it('槽位超时返回 429,此前不能发 SSE 响应头', async () => {
    vi.spyOn(generationSlots, 'acquire').mockRejectedValueOnce(new Error('排队超时'));
    const generate = vi.fn();
    const controller = new WizardController({ generate, slot } as unknown as WizardService);
    const r = reply();
    await controller.generate(user, input, r.asReply);
    expect(r.res.code).toHaveBeenCalledWith(429);
    expect(r.raw.flushHeaders).not.toHaveBeenCalled();
    expect(r.raw.setHeader).not.toHaveBeenCalled();
    expect(generate).not.toHaveBeenCalled();
    expect(r.raw.listenerCount('close')).toBe(0);
  });

  it('断线传递取消且停止写入,实际任务退出后才释放共享槽位', async () => {
    const held = await Promise.all(Array.from({ length: 3 }, () => generationSlots.acquire()));
    let complete!: () => void;
    let started!: () => void;
    const start = new Promise<void>(resolve => { started = resolve; });
    let signal!: AbortSignal;
    let write!: (event: unknown) => void;
    const generate = vi.fn(async (_user, _input, writer, s) => {
      signal = s; write = writer; started();
      await new Promise<void>(resolve => { complete = resolve; });
    });
    const controller = new WizardController({ generate, slot } as unknown as WizardService);
    const r = reply();
    const task = controller.generate(user, input, r.asReply);
    await start;
    r.raw.emit('close');
    expect(signal.aborted).toBe(true);
    write({ type: 'done' });
    expect(r.raw.write).not.toHaveBeenCalled();
    let acquired = false;
    const waiting = generationSlots.acquire().then(release => { acquired = true; release(); });
    await Promise.resolve();
    expect(acquired).toBe(false);
    complete();
    await task;
    await waiting;
    expect(acquired).toBe(true);
    held.forEach(release => release());
    expect(r.raw.listenerCount('close')).toBe(0);
  });
});

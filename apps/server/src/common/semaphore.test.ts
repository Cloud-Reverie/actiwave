import { describe, expect, it, vi, afterEach } from 'vitest';
import { Semaphore } from './semaphore';

afterEach(() => vi.useRealTimers());

describe('Semaphore', () => {
  it('单槽位连续交接 100 次后仍可取得,重复释放无副作用', async () => {
    vi.useFakeTimers();
    const slots = new Semaphore(1, 30);
    let release = await slots.acquire();
    for (let i = 0; i < 100; i++) {
      const next = slots.acquire();
      release();
      release();
      const result = expect(next).resolves.toBeTypeOf('function');
      await vi.advanceTimersByTimeAsync(31);
      await result;
      release = await next;
    }
    release();
    const last = slots.acquire();
    const ready = expect(last).resolves.toBeTypeOf('function');
    await vi.advanceTimersByTimeAsync(31);
    await ready;
    (await last)();
  });

  it('排队超时后不占位', async () => {
    vi.useFakeTimers();
    const slots = new Semaphore(1, 10);
    const release = await slots.acquire();
    const waiting = expect(slots.acquire()).rejects.toThrow('排队超时');
    await vi.advanceTimersByTimeAsync(11);
    await waiting;
    release();
    (await slots.acquire())();
  });

  it('取消排队移除 waiter,取消与交接竞争时槽位仍可归还', async () => {
    const slots = new Semaphore(1, 100);
    const release = await slots.acquire();
    const abort = new AbortController();
    const waiting = expect(slots.acquire(abort.signal)).rejects.toThrow('cancelled');
    abort.abort(new Error('cancelled'));
    await waiting;
    release();
    const next = await slots.acquire();
    const already = new AbortController();
    already.abort(new Error('cancelled'));
    await expect(slots.acquire(already.signal)).rejects.toThrow('cancelled');
    next();
    (await slots.acquire())();
  });

  it('四槽位压力下实际并发不超过四,异常后释放', async () => {
    const slots = new Semaphore(4, 1000);
    let active = 0, peak = 0;
    await Promise.allSettled(Array.from({ length: 40 }, (_, i) => slots.run(async () => {
      peak = Math.max(peak, ++active);
      await new Promise(resolve => setTimeout(resolve, 1));
      active--;
      if (i % 3 === 0) throw new Error('expected');
    })));
    expect(peak).toBe(4);
    expect(active).toBe(0);
  });
});

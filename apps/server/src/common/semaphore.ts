/**
 * 进程内信号量(ADR-041 并发控制):LLM/SSE 长任务上限,超出排队,排队超时拒。
 * acquire() 返回释放函数(令牌式,SSE 手写流场景 finally 调用);单实例语义——
 * 多实例部署时每实例各自限额(总并发=实例数×max;真需全局限额时换 Redis 计数再立项)。
 */
export class Semaphore {
  private active = 0;
  private readonly waiters: Array<() => void> = [];

  constructor(
    private readonly max: number,
    private readonly queueTimeoutMs: number,
  ) {}

  /** 拿槽位:立即有位返回释放函数;无位排队,超时抛错(不占位) */
  async acquire(): Promise<() => void> {
    if (this.active >= this.max) {
      await new Promise<void>((resolve, reject) => {
        const timer = setTimeout(() => {
          const i = this.waiters.indexOf(wake);
          if (i >= 0) this.waiters.splice(i, 1);
          reject(new Error("生成任务排队超时,请稍后重试"));
        }, this.queueTimeoutMs);
        const wake = () => {
          clearTimeout(timer);
          resolve();
        };
        this.waiters.push(wake);
      });
    }
    this.active++;
    let released = false;
    return () => {
      if (released) return;
      released = true;
      this.active--;
      const next = this.waiters.shift();
      if (next) {
        this.active++;
        next();
      }
    };
  }

  /** 包裹式用法(非手写流场景) */
  async run<T>(fn: () => Promise<T>): Promise<T> {
    const release = await this.acquire();
    try {
      return await fn();
    } finally {
      release();
    }
  }
}

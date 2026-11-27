/** 游玩埋点按天聚合与原始事件清理(ADR-062):每小时一次,启动时先跑一次;函数本身幂等、有库级锁。 */
import { PLAY_ROLLUP_INTERVAL_MS, purgePlayEvents, rollupPlayEvents } from '@actiwave/db/telemetry';
import type { ExecutionDeps } from './execution';
import { log } from '../log';

export function startPlayRollup(deps: Pick<ExecutionDeps, 'db'>): () => Promise<void> {
  let running: Promise<void> | undefined;
  let stopped = false;
  const tick = () => {
    if (stopped || running) return;
    running = (async () => {
      await rollupPlayEvents(deps.db);
      const removed = await purgePlayEvents(deps.db);
      if (removed) log.info('游玩埋点原始事件已清理', { removed });
    })()
      .catch((error) => log.error('游玩埋点聚合失败', { error: String(error) }))
      .finally(() => {
        running = undefined;
      });
  };
  const timer = setInterval(tick, PLAY_ROLLUP_INTERVAL_MS);
  tick();
  return async () => {
    stopped = true;
    clearInterval(timer);
    await running;
  };
}

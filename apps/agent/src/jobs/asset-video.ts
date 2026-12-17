import { assetVideoJob } from '@actiwave/queue';
import { processGenerationJob, type ExecutionDeps } from './execution';
export type AssetVideoDeps = ExecutionDeps;
export const processVideoJob = (assetId: string, deps: ExecutionDeps) => processGenerationJob(assetId, deps, 'video');
/** 只挂处理函数:队列声明(ensure)在入口里、等内容迁移开放之前做(ADR-079) */
export async function registerAssetVideo(deps: ExecutionDeps): Promise<void> {
  await deps.queue.on(assetVideoJob, ({ assetId }) => processVideoJob(assetId, deps));
}

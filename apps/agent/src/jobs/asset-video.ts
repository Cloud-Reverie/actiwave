import { assetVideoJob } from '@actiwave/queue';
import { processGenerationJob, type ExecutionDeps } from './execution';
export type AssetVideoDeps = ExecutionDeps;
export const processVideoJob = (assetId: string, deps: ExecutionDeps) => processGenerationJob(assetId, deps, 'video');
export async function registerAssetVideo(deps: ExecutionDeps): Promise<void> {
  await deps.queue.ensure(assetVideoJob);
  await deps.queue.on(assetVideoJob, ({ assetId }) => processVideoJob(assetId, deps));
}

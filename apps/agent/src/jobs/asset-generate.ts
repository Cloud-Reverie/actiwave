import { assetGenerateJob } from '@actiwave/queue';
import { processGenerationJob, type ExecutionDeps } from './execution';
export const processImageJob = (assetId: string, deps: ExecutionDeps) => processGenerationJob(assetId, deps, 'image');
export async function registerAssetGenerate(deps: ExecutionDeps): Promise<void> {
  await deps.queue.ensure(assetGenerateJob);
  await deps.queue.on(assetGenerateJob, ({ assetId }) => processImageJob(assetId, deps), { teamSize: 2 });
}

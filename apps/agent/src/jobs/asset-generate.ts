import { assetGenerateJob } from '@actiwave/queue';
import { processGenerationJob, type ExecutionDeps } from './execution';
export const processImageJob = (assetId: string, deps: ExecutionDeps) => processGenerationJob(assetId, deps, 'image');
/** teamSize:同时处理的图片任务数(ADR-041 缺省 2);随渠道配额由 AGENT_IMAGE_TEAM_SIZE 配置 */
export async function registerAssetGenerate(deps: ExecutionDeps, teamSize = 2): Promise<void> {
  await deps.queue.ensure(assetGenerateJob);
  await deps.queue.on(assetGenerateJob, ({ assetId }) => processImageJob(assetId, deps), { teamSize });
}

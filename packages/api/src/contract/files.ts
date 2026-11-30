import { z } from 'zod';
import type { FileManifestEntry } from '@actiwave/db';
import { fileManifestEntryColumns } from './table-views.gen';
export type { FileManifestEntry } from '@actiwave/db';
export const FileManifestEntrySchema: z.ZodType<FileManifestEntry> = fileManifestEntryColumns
  .extend({blobId:z.uuid(),url:z.string(),sha256:z.string().regex(/^[a-f0-9]{64}$/),size:z.number().int().nonnegative()});

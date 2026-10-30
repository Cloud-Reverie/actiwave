import { z } from 'zod';
import { createSelectSchema } from 'drizzle-zod';
import { cBlobs, type FileManifestEntry } from '@actiwave/db';
export type { FileManifestEntry } from '@actiwave/db';
export const FileManifestEntrySchema: z.ZodType<FileManifestEntry> = createSelectSchema(cBlobs).pick({backend:true,storageKey:true,sha256:true,size:true,mime:true})
  .extend({blobId:z.uuid(),url:z.string(),sha256:z.string().regex(/^[a-f0-9]{64}$/),size:z.number().int().nonnegative()});

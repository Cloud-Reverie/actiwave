import { createHash } from 'node:crypto';
import { createWriteStream } from 'node:fs';
import { Readable, Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
/** 背压贯穿下载和文件写入;只在完整落盘后返回manifest所需的真实摘要。 */
export async function saveStream(source: Readable, destination: string): Promise<{ sha256: string; size: number }> {
  const hash = createHash('sha256'); let size = 0;
  const meter = new Transform({ transform(chunk, _encoding, done) { hash.update(chunk); size += chunk.length; done(null, chunk); } });
  await pipeline(source, meter, createWriteStream(destination, { flags: 'wx' }));
  return { sha256: hash.digest('hex'), size };
}

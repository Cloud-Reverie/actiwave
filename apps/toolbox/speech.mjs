// 听写(ADR-101):一段 16 kHz 单声道 PCM(s16le,标准输入)→ 声音总长和每个字从第几毫秒开始(JSON,标准输出)。
// 每次单独起一个进程:模型约 240 MB,载入后占四百多 MB 内存,用完随进程一起还给系统,平时不占。
// 听不出话(只有环境声、音乐)时 tokens 是空的或零星一两个字。不判断说的是不是台词,那是 server 拿剧本去对的事。
import { createRequire } from "node:module";
import { join } from "node:path";

const RATE = 16_000;
/** 模型一次听半分钟以内最稳:更长的在 20 到 28 秒之间挑最安静的一处切开 */
const MAX_CHUNK = 28 * RATE, MIN_CHUNK = 20 * RATE, FRAME = RATE / 10;

/** 切成一段段 [起, 止) */
export function chunksOf(samples) {
  const out = [];
  let from = 0;
  while (samples.length - from > MAX_CHUNK) {
    let cut = from + MAX_CHUNK, quietest = Infinity;
    for (let at = from + MIN_CHUNK; at + FRAME <= from + MAX_CHUNK; at += FRAME) {
      let energy = 0;
      for (let i = at; i < at + FRAME; i++) energy += samples[i] * samples[i];
      if (energy < quietest) { quietest = energy; cut = at + FRAME / 2; }
    }
    out.push([from, cut]);
    from = cut;
  }
  if (samples.length > from) out.push([from, samples.length]);
  return out;
}

/** 听写整段;返回 [[文字片段, 毫秒], …],按时间排 */
export function transcribe(samples, dir) {
  const { OfflineRecognizer } = createRequire(import.meta.url)("sherpa-onnx-node");
  const recognizer = new OfflineRecognizer({
    featConfig: { sampleRate: RATE, featureDim: 80 },
    modelConfig: {
      senseVoice: { model: join(dir, "model.int8.onnx"), language: "auto", useInverseTextNormalization: 0 },
      tokens: join(dir, "tokens.txt"), numThreads: 1, provider: "cpu", debug: 0,
    },
  });
  const tokens = [];
  for (const [from, to] of chunksOf(samples)) {
    const stream = recognizer.createStream();
    stream.acceptWaveform({ sampleRate: RATE, samples: samples.slice(from, to) });
    recognizer.decode(stream);
    const result = recognizer.getResult(stream);
    result.tokens.forEach((text, i) => tokens.push([text, Math.round((from / RATE + result.timestamps[i]) * 1000)]));
  }
  return tokens;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const parts = [];
  for await (const part of process.stdin) parts.push(part);
  const pcm = Buffer.concat(parts);
  const samples = new Float32Array(pcm.length >> 1);
  for (let i = 0; i < samples.length; i++) samples[i] = pcm.readInt16LE(i * 2) / 32768;
  process.stdout.write(JSON.stringify({ ms: Math.round((samples.length / RATE) * 1000), tokens: samples.length ? transcribe(samples, process.argv[2]) : [] }));
}

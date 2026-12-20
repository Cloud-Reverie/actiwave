// 构建后核对 dist(ADR-086、坑 P-137):Pi 和 openai SDK 已经打进包里,ESM 和 CJS 两份都能跑完一轮本地模拟模型。
// 生产镜像不装 Pi,打包出问题时这里先失败,不要等到服务端启动。
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { builtinModules } from 'node:module';

const here = new URL('../dist/', import.meta.url);
const builtins = new Set(builtinModules.flatMap((m) => [m, `node:${m}`]));

for (const file of ['index.js', 'index.cjs']) {
  const code = await readFile(new URL(file, here), 'utf8');
  const statics = [...code.matchAll(/(?:^|\n)\s*import\s[^;]*?from\s*"([^"]+)"|\brequire\("([^"]+)"\)/g)]
    .map((m) => m[1] ?? m[2])
    .filter((name) => !name.startsWith('.') && !builtins.has(name));
  if (statics.length) throw new Error(`${file} 还静态引用了外部包:${[...new Set(statics)].join(', ')}`);
}

const round = async (kernel, label) => {
  const out = await kernel.runKernel({
    model: { api: 'scripted', baseUrl: '', upstream: 'check', apiKey: '' },
    systemPrompt: 'check',
    tools: [{ name: 'look', description: 'look', parameters: { type: 'object', properties: {} }, execute: async () => ({ text: 'ok' }) }],
    history: [],
    prompt: '核对',
  });
  if (out.stop !== 'completed' || out.steps !== 2) throw new Error(`${label} 跑一轮没有正常结束:${JSON.stringify({ stop: out.stop, steps: out.steps, error: out.error })}`);
};

await round(await import(new URL('index.js', here).href), 'ESM');
await round(createRequire(import.meta.url)('../dist/index.cjs'), 'CJS');
console.log('assistant-kernel dist ok (esm + cjs)');

/**
 * dev 工作流薄壳:产出 apps/player/assets/engine/engine.js( player flutter run 前跑一次)。
 * 用法:pnpm --filter @actiwave/builder build:engine
 */
import { buildPlayerEngine } from "../src/export/build-engine";

const out = await buildPlayerEngine(process.argv[2]);
console.log(`[build-engine] engine.js → ${out}`);

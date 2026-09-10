import { mkdir, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import * as esbuild from "esbuild";
import { resolvePlayerDir } from "../player-path";

/**
 * 引擎单源打包:packages/runtime-core(纯函数,零框架依赖)→ 单文件 IIFE,
 * 供 Flutter player 经 flutter_js(QuickJS/JSC)加载——TS 引擎不重写,Dart 只发事件收命令。
 *
 * 产物三段:BigInt shim(QuickJS 无 BigInt 全局,zod v4 模块初始化需要该符号;
 * 引擎链路不变量不走 bigint,见 pitfalls P-51)+ runtime-core IIFE + __aw 胶水。
 */

/** QuickJS(flutter_js Android)缺 BigInt 全局的兜底 shim;仅保证 zod 模块加载 */
const BIGINT_SHIM = `if (typeof globalThis.BigInt === 'undefined') {
  globalThis.BigInt = function (v) {
    return { __fakeBigInt: true, value: String(v), toString: function () { return String(v); } };
  };
  Object.defineProperty(globalThis.BigInt, 'name', { value: 'BigInt' });
}
`;

/**
 * Dart 桥约定(flutter_js evaluate;入参兼容对象与 JSON 字符串):
 *   __aw.init(bundle)   → JSON {state, commands}   (newGame)
 *   __aw.send(event)    → JSON {state, commands}   (transition)
 *   __aw.peek()         → JSON peekNextBeat | null
 *   __aw.serialize()    → JSON SaveData
 *   __aw.version()      → ENGINE_VERSION
 */
const GLUE = `globalThis.__aw = {
  init: function (bundleJson) {
    globalThis.__bundle = typeof bundleJson === 'string' ? JSON.parse(bundleJson) : bundleJson;
    var r = __AWEngine.newGame(globalThis.__bundle);
    globalThis.__state = r.state;
    return JSON.stringify(r);
  },
  send: function (eventJson) {
    var e = typeof eventJson === 'string' ? JSON.parse(eventJson) : eventJson;
    var r = __AWEngine.transition(globalThis.__state, e, globalThis.__bundle);
    globalThis.__state = r.state;
    return JSON.stringify(r);
  },
  peek: function () {
    return JSON.stringify(__AWEngine.peekNextBeat(globalThis.__state, globalThis.__bundle));
  },
  serialize: function () {
    return JSON.stringify(__AWEngine.serialize(globalThis.__state));
  },
  version: function () { return __AWEngine.ENGINE_VERSION; },
};
`;

/** 打包 runtime-core 为 player 可加载的 engine.js(幂等;outFile 缺省=player 模板内) */
export async function buildPlayerEngine(outFile?: string): Promise<string> {
  const target = outFile ?? join(resolvePlayerDir(), "assets", "engine", "engine.js");
  // 入口取 runtime-core 的 CJS 产物(require.resolve 兜底 main 字段;IIFE 全局=module.exports)
  const entry = createRequire(import.meta.url).resolve("@actiwave/runtime-core");
  const result = await esbuild.build({
    entryPoints: [entry],
    bundle: true,
    format: "iife",
    globalName: "__AWEngine",
    target: "es2020",
    minify: true,
    legalComments: "none",
    write: false,
  });
  const iife = result.outputFiles[0]!.text;
  await mkdir(dirname(target), { recursive: true });
  await writeFile(target, `${BIGINT_SHIM}${iife}\n${GLUE}`);
  return target;
}

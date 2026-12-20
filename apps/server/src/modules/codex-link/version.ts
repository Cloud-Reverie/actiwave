/**
 * 连接器的版本(ADR-092):服务端随包发的最新版、能领任务的最低版本。
 * 单独一个文件:后台渠道页(llm 模块)也要读,不经过 codex-link 的服务。
 */
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";

/** 连接器的版本:读包里的 package.json(安装包按这个版本号打) */
export const LINK_VERSION: string = (() => {
  for (const dir of [resolve(process.cwd(), "../../packages/codex-link"), resolve(__dirname, "../../../../../packages/codex-link")]) {
    const file = resolve(dir, "package.json");
    if (existsSync(file)) return (JSON.parse(readFileSync(file, "utf8")) as { version: string }).version;
  }
  return "0.0.0";
})();
/** 低于这个版本的连接器领不到任务(协议不兼容时调高,创作者重新连接一次即可) */
export const MIN_LINK_VERSION = "0.1.0";
/**
 * 能连的电脑系统:第一版只开放 macOS。连接器的 Windows、Linux 部分写好了但还没在实机上测过,
 * 测过后加进来(连接器 bin/codex-link.js 的 SUPPORTED 一起改)。
 */
export const SUPPORTED_OS: readonly string[] = ["darwin"];

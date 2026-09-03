/**
 * dev 守护:tsc --watch 编译(发 emitDecoratorMetadata,tsx 不发)到 dist/,
 * node --watch 跟随产物重启;Ctrl+C 时两个子进程一并退出,不留孤儿。
 */
import { spawn } from "node:child_process";

const tsc = spawn("npx", ["tsc", "-p", "tsconfig.json", "--watch", "--preserveWatchOutput"], {
  stdio: ["ignore", "inherit", "inherit"],
});
const node = spawn("node", ["--watch", "dist/main.js"], {
  stdio: ["ignore", "inherit", "inherit"],
});

console.log(`[dev] tsc watch pid=${tsc.pid} · node watch pid=${node.pid}`);

function shutdown() {
  tsc.kill("SIGTERM");
  node.kill("SIGTERM");
  process.exit(0);
}
process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
tsc.on("exit", (code) => {
  node.kill("SIGTERM");
  process.exit(code ?? 0);
});
node.on("exit", (code) => {
  tsc.kill("SIGTERM");
  process.exit(code ?? 0);
});

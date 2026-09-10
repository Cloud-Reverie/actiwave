import { spawn } from "node:child_process";
import { createWriteStream } from "node:fs";
import archiver from "archiver";

/** 本地/远程模式共享:跑外部命令(zsh -ic 取全量 PATH,P-52) */
export function run(cmd: string, args: string[], cwd: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const line = [cmd, ...args].join(" ");
    const child = spawn("zsh", ["-ic", line], { cwd, stdio: ["ignore", "inherit", "inherit"] });
    child.on("error", reject);
    child.on("exit", (code) =>
      code === 0
        ? resolve()
        : reject(new Error(`${cmd} 构建失败(退出码 ${code});确认构建机已装 ${cmd === "flutter" ? "Flutter+Xcode" : cmd}`)),
    );
  });
}

/** 目录打 zip(store 不压缩:可执行已是二进制),顶层保留目录名 */
export function zipDirectory(dir: string, topName: string, outPath: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const output = createWriteStream(outPath);
    const archive = archiver("zip", { store: true });
    output.on("close", () => resolve());
    archive.on("error", reject);
    archive.pipe(output);
    archive.directory(dir, topName);
    void archive.finalize();
  });
}

/** player 模板复制过滤:本机构建产物/依赖缓存不进副本 */
export function templateFilter(src: string): boolean {
  const exclude = ["/.dart_tool", "/build", "/.git", "/Pods", "/ephemeral", "/.flutter-plugins"];
  return !exclude.some((seg) => src.includes(seg));
}

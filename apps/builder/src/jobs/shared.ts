import { spawn } from "node:child_process";
import { createWriteStream } from "node:fs";
import archiver from "archiver";

/** 常驻进程的 PATH 可能不含 Homebrew(gh 在那里),补上常见目录 */
const EXTRA_PATH = ["/opt/homebrew/bin", "/usr/local/bin", "/usr/bin", "/bin", "/usr/sbin", "/sbin"];

/**
 * 跑外部命令:参数按数组直接传给进程,不经 shell(路径含空格/中文也安全)。
 * 失败时带上命令名与退出码,作为导出任务的失败原因。
 */
export function run(cmd: string, args: string[], cwd: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const path = [process.env.PATH ?? "", ...EXTRA_PATH].filter(Boolean).join(":");
    const child = spawn(cmd, args, { cwd, stdio: ["ignore", "inherit", "inherit"], env: { ...process.env, PATH: path } });
    child.on("error", (error) => reject(new Error(`无法运行 ${cmd}:${error.message}(确认构建机已安装)`)));
    child.on("exit", (code) => (code === 0 ? resolve() : reject(new Error(`${cmd} 执行失败(退出码 ${code})`))));
  });
}

/** 目录打 zip,顶层保留目录名;保留文件权限(可执行位)。标准压缩:媒体压不动,但可执行文件能省约三成 */
export function zipDirectory(dir: string, topName: string, outPath: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const output = createWriteStream(outPath);
    const archive = archiver("zip", { zlib: { level: 6 } });
    output.on("close", () => resolve());
    archive.on("error", reject);
    archive.pipe(output);
    archive.directory(dir, topName);
    void archive.finalize();
  });
}

/**
 * @actiwave/assistant-kernel:小秘书的内核适配包(ADR-086)。
 * 仓库里唯一引用 Pi(pi-ai、pi-agent-core)的地方;Pi 是开发依赖,构建时打进 dist,生产镜像不安装 Pi。
 */
export * from './types';
export { runKernel, addUsage, ZERO_USAGE } from './run';
export { defaultScript } from './scripted';

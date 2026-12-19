/**
 * 小秘书 worker 进程最先加载的一份(在共享日志、配置之前):日志行的 service 标成 actiwave-assistant,
 * 和 API 进程的 actiwave-server 区分开(两者同一个镜像、同一份代码)。
 */
process.env.LOG_SERVICE ??= "actiwave-assistant";

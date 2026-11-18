# W6 发布与安全改编验收

2026-10-30，本地提交 `ccc26c4`。

发布使用Repeatable Read、项目行锁、幂等请求键，原子写入PlayBundle、源快照、manifest、历史文件引用及发布指针。公开元信息固定到发布版本；改编明确sourceVersion，只从源快照复制允许的编辑内容和共享文件，重映射ID并校验后一起提交。旧版只有Bundle时继续播放/导出，重新发布后才开放改编。builder标题、内容和文件校验来自选定版本。

该提交验收：224项纯单测、142项真实数据库/API集成、类型检查及隔离生产构建通过。覆盖20次同键并发、不同键递增、事务故障回滚、编辑/发布快照一致、秘密草稿隔离、历史稳定、原作删除后共享保护、旧Bundle兼容和损坏manifest拒绝。

后续浏览器走查：公开页仍为“星海回声 · 发布版”v1；点击改编进入新作品，设定集只有发布时的“领航员”，没有后加的秘密角色。截图：architecture-hardening-w6-published.png、architecture-hardening-w6-remix.png。

迁移0027未应用开发/生产库。工程说明在code/docs/publication-protocol.md。

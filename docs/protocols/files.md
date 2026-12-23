# 文件身份与引用(ADR-042/W5)

`c_blobs`保存不可变物理文件的backend/key/sha256/size/mime/state。`c_asset_files`按资产与槽位绑定blob;`c_version_files`固定每个发布URL对应的blob;导出任务通过blobId引用产物。生成执行的已落盘意向也阻止回收,避免长时间待核对的付费产物被删。相同backend/key只有一个身份,不同校验值不能覆盖登记。默认存储仍是local,未实现S3后端。

上传/生成/导出在落盘后,将校验信息、引用与业务终态同事务提交,执行租约依然有效。新生成文件采用唯一`blobs/<uuid>.<ext>`地址,文件写入先临时文件再原子发布,同key同内容可幂等重放,不同内容拒绝覆盖。目录扫描跳过符号链接和.partial文件。旧URL保持不变,不把旧版本指向新文件。

拍的视频(kind=video,带shotId+beatId)在生成成功的同一事务里自动设为adopted,目录和名字受理时写好(ADR-093);其余资产由创作者采纳。采纳只设置adopted、目录和展示名,与实体槽位回填同事务,不copy/move物理文件。路径里有tmp也可已采纳;图片参考、资产库、任务页和播放器使用显式状态。图组按槽位读取c_asset_files的文件key,不要求同一物理目录。storageKey/provenance中的locator是兼容投影,读取先用显式绑定覆盖;未回填旧记录保留兼容读取。

迁移0026只增结构、按旧路径推断一次adopted并保持GC关闭。随后在暂停文件修改的窗口运行server脚本:

```
DATABASE_URL=... STORAGE_DIR=... node apps/server/scripts/file-catalog.mjs backfill --apply /受控目录/file-report.json
```

脚本要求显式DATABASE_URL,不读取默认开发配置。逐资产、所有历史Bundle及导出产物回填引用,版本文件清单按Bundle重建时把源快照素材引用的文件（画布板的图等不进Bundle的）也算进去，否则回填一次改编就会报「源快照文件清单不完整」；还扫描W1遗留副本与孤立文件。每个已存在文件实际读摘要;缺文件列出受影响资产/版本,报告非零退出码,不伪造校验值、不写完成标记。再次运行不重复blob或引用。旧版本无源快照的问题留给W6,不能拿现稿伪造历史。

GC不自动启动。需全量回填成功、隔离恢复验证且至少观察7天,再由运维显式启用c_file_control.gcEnabled;首次无引用还需额外保留7天。出现未回填资产/版本或有效备份租约立即阻断。引用新增先锁blob并检查ready,GC先锁blob重查引用再标记deleting,此后新增引用被拒绝。删除失败保留deleting可重试;只回收本实例local后端,不误删其他后端。项目/资产删除只移除自己的引用,共享或历史版本引用继续保护文件。

```
DATABASE_URL=... STORAGE_DIR=... node apps/server/scripts/file-catalog.mjs gc --apply /受控目录/gc-report.json
```

现状:生产已于2026-11-15执行0026迁移与全量回填(254条资产、7个历史版本、98个物理文件,无异常);GC仍关闭,启用须经上述门槛。应用回退必须保留引用表、显式采纳状态与原文件URL,不可退回按tmp路径判断或无引用检查的删除实现。

本地验证:file-references.integration.test.ts覆盖共享/历史保护、槽位映射、重复回填、缺失清单、GC默认关闭/备份租约和迟到引用栅栏。生成/上传/builder原有回归继续验证终态协议。旧库升级验证adopted兼容回填;存储两实现验证摘要、扫描与不可变写入。

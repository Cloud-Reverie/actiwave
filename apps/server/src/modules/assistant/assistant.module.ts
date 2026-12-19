import { Module } from "@nestjs/common";
import { AssetsModule } from "../assets/assets.module";
import { DraftsModule } from "../drafts/drafts.module";
import { LlmModule } from "../llm/llm.module";
import { ProjectsModule } from "../projects/projects.module";
import { AssistantAdminController, AssistantController } from "./assistant.controller";
import { AssistantService } from "./assistant.service";
import { ChangesetService } from "./changesets";
import { ActionService } from "./actions";
import { MediaActions } from "./media";
import { AssistantDrafts } from "./drafts";
import { AssistantAssets } from "./assets";
import { AssistantExecutor, LocalAssistantExecutor } from "./executor";
import { AssistantRunner } from "./runner";
import { WorkSnapshots } from "./work";

/**
 * 小秘书(ADR-086)。执行器在第零期到第三期是进程内的;第四期换 worker 时只换 AssistantExecutor 的提供方。
 * 计费走 LlmModule 的 QuotaService(来源 assistant,关联到运行 id);读作品用 ProjectsModule 的剧本内容;
 * 改动集(ADR-087)的应用和撤销走分镜操作服务和作品仓库;媒体生成(ADR-089)走 AssetsModule 的画布板批量生成和对白配音。
 */
@Module({
  imports: [LlmModule, ProjectsModule, DraftsModule, AssetsModule],
  controllers: [AssistantController, AssistantAdminController],
  providers: [
    AssistantService,
    AssistantRunner,
    ChangesetService,
    ActionService,
    MediaActions,
    AssistantDrafts,
    AssistantAssets,
    WorkSnapshots,
    {
      provide: AssistantExecutor,
      useFactory: (runner: AssistantRunner) => new LocalAssistantExecutor((runId, ctx) => runner.run(runId, ctx)),
      inject: [AssistantRunner],
    },
  ],
})
export class AssistantModule {}

import { Module } from "@nestjs/common";
import { AssetsModule } from "../assets/assets.module";
import { CodexLinkModule } from "../codex-link/codex-link.module";
import { DraftsModule } from "../drafts/drafts.module";
import { LlmModule } from "../llm/llm.module";
import { ProjectsModule } from "../projects/projects.module";
import { ChangesetService } from "./changesets";
import { ActionService } from "./actions";
import { MediaActions } from "./media";
import { AssistantDrafts } from "./drafts";
import { ChatPricing } from "./chat-price";
import { PromptActions } from "./prompts";
import { AssistantAssets } from "./assets";
import { AssistantCompactor } from "./compaction";
import { AssistantRunner } from "./runner";
import { WorkSnapshots } from "./work";
import { AssistantWiki } from "./wiki";
import { WikiQuestions } from "../wiki/wiki-questions";
import { WikiService } from "../wiki/wiki.service";

/**
 * 小秘书的循环和它用到的服务(ADR-090):对话接口(AssistantModule)和 worker 进程(AssistantWorkerModule)共用。
 * 计费走 LlmModule 的 QuotaService(来源 assistant,关联到运行 id);读作品用 ProjectsModule 的剧本内容;
 * 改动集(ADR-087)的应用和撤销走分镜操作服务和作品仓库;媒体生成(ADR-089)走 AssetsModule 的画布板批量生成和对白配音。
 */
@Module({
  imports: [LlmModule, ProjectsModule, DraftsModule, AssetsModule, CodexLinkModule],
  providers: [AssistantRunner, AssistantCompactor, ChangesetService, ActionService, ChatPricing, PromptActions, MediaActions, AssistantDrafts, AssistantAssets, AssistantWiki, WikiQuestions, WikiService, WorkSnapshots],
  exports: [LlmModule, CodexLinkModule, AssistantRunner, ChangesetService, ActionService, MediaActions, AssistantDrafts, AssistantAssets, WorkSnapshots],
})
export class AssistantCoreModule {}

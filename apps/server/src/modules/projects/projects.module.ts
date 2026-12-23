import { Module, type OnApplicationBootstrap } from "@nestjs/common";
import { env } from "../../config";
import { syncPackAssets } from "./pack-assets";
import { LlmModule } from "../llm/llm.module";
import { AssetsModule } from "../assets/assets.module";
import { ProjectsController } from "./projects.controller";
import { WizardController } from "./wizard.controller";
import { ProjectsRepository } from "./projects.repository";
import { ProjectsService } from "./projects.service";
import { PromptWriteController, PromptWriteService } from "./prompt-write";
import { WizardService } from "./wizard.service";
import { ProgressService } from "./progress.service";
import { ScriptService } from "./script.service";
import { LocalizationsController } from "./localizations.controller";
import { LocalizationsService } from "./localizations.service";

@Module({
  imports: [LlmModule, AssetsModule], // AI 写提示词(ADR-026)与新建向导(ADR-038)复用 skill 执行(runSkillOnce);译文配音复用资产受理(ADR-074)
  controllers: [WizardController, ProjectsController, LocalizationsController, PromptWriteController],
  providers: [ProjectsService, ProjectsRepository, WizardService, ScriptService, ProgressService, LocalizationsService, PromptWriteService],
  exports: [ProjectsService, ProjectsRepository, ScriptService, ProgressService, LocalizationsService, PromptWriteService], // PublishingModule 复用组装与仓库(ADR-028);小秘书读作品用剧本内容(ADR-086)、补翻用译文服务(ADR-088)
})
export class ProjectsModule implements OnApplicationBootstrap {
  /** 纹样包位图素材同步进对象存储(B2c);失败只记日志,不阻塞启动 */
  async onApplicationBootstrap() {
    await syncPackAssets(env.PACK_ASSET_DIR).catch(() => undefined);
  }
}

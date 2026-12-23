import { Module } from "@nestjs/common";
import { LlmModule } from "../llm/llm.module";
import { WikiQuestions } from "./wiki-questions";
import { WikiAdminController, WikiController } from "./wiki.controller";
import { WikiService } from "./wiki.service";

@Module({
  imports: [LlmModule],
  controllers: [WikiController, WikiAdminController],
  providers: [WikiService, WikiQuestions],
})
export class WikiModule {}

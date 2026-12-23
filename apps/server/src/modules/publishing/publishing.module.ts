import { Module } from "@nestjs/common";
import { ProjectsModule } from "../projects/projects.module";
import { WorksController } from "./publishing.controller";
import { PlayEventsService } from "./play-events.service";
import { SampleWorkAdminController, SampleWorkController } from "./sample-work.controller";
import { SampleWorkService } from "./sample-work.service";
import { WorksService } from "./works.service";

/** 发布与消费域(ADR-028):works 匿名端点;发布/下线逻辑在 ProjectsService(projects 域)。 */
@Module({
  imports: [ProjectsModule],
  controllers: [WorksController, SampleWorkController, SampleWorkAdminController],
  providers: [WorksService, PlayEventsService, SampleWorkService],
})
export class PublishingModule {}

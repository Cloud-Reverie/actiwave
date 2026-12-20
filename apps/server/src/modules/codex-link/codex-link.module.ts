import { Module } from "@nestjs/common";
import { CodexLinkConnectorController, CodexLinkController } from "./codex-link.controller";
import { CodexLinkService } from "./codex-link.service";

/** 接入我的 Codex(ADR-092):连接、电脑、任务和长轮询 */
@Module({
  controllers: [CodexLinkController, CodexLinkConnectorController],
  providers: [CodexLinkService],
  exports: [CodexLinkService],
})
export class CodexLinkModule {}

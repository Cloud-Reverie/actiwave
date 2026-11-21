import { Module } from "@nestjs/common";
import { CasbinModule } from "../../common/casbin/casbin.module";
import { ClientAppAdminController, ClientAppMeController, ClientAppWorksController } from "./client-app.controller";
import { ClientAppService } from "./client-app.service";

/** 移动端作品库相关能力(ADR-049):云存档、屏蔽、举报与下架、账号删除 */
@Module({
  imports: [CasbinModule],
  controllers: [ClientAppMeController, ClientAppWorksController, ClientAppAdminController],
  providers: [ClientAppService],
})
export class ClientAppModule {}

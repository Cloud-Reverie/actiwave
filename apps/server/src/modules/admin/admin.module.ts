import { Module } from "@nestjs/common";
import { CasbinModule } from "../../common/casbin/casbin.module";
import { UsersModule } from "../users/users.module";
import { AdminController } from "./admin.controller";
import { AdminRoleController } from "./admin-role.controller";
import { AdminService } from "./admin.service";

@Module({
  imports: [UsersModule, CasbinModule],
  controllers: [AdminController, AdminRoleController],
  providers: [AdminService],
})
export class AdminModule {}

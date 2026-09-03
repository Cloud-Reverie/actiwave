import { Module } from "@nestjs/common";
import { APP_GUARD } from "@nestjs/core";
import { JwtModule, type JwtSignOptions } from "@nestjs/jwt";
import { env } from "../../config";
import { JwtAuthGuard } from "../../common/guards/jwt-auth.guard";
import { CasbinService } from "../../common/casbin/casbin.service";
import { CasbinModule } from "../../common/casbin/casbin.module";
import { PermissionsGuard } from "../../common/guards/permissions.guard";
import { UsersModule } from "../users/users.module";
import { AuthController } from "./auth.controller";
import { AuthService } from "./auth.service";

@Module({
  imports: [
    CasbinModule,
    UsersModule,
    JwtModule.register({
      secret: env.JWT_SECRET,
      // "7d" 等时长串,jsonwebtoken 的类型要求 StringValue 模板类型,收敛之
      signOptions: {
        expiresIn: env.JWT_EXPIRES_IN as NonNullable<JwtSignOptions["expiresIn"]>,
      },
    }),
  ],
  controllers: [AuthController],
  providers: [
    AuthService,
    // 注册顺序即执行顺序:先认证(注入 request.user),再授权
    { provide: APP_GUARD, useClass: JwtAuthGuard },
    { provide: APP_GUARD, useClass: PermissionsGuard },
  ],
  exports: [JwtModule],
})
export class AuthModule {}

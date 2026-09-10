import { Module } from "@nestjs/common";
import { BuilderController } from "./builder.controller";

/** builder 域(ADR-034):构建机出站轮询的 HTTP 面;鉴权=BUILDER_TOKEN(非用户 JWT)。 */
@Module({
  controllers: [BuilderController],
})
export class BuilderModule {}

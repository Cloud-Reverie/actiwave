import { Body, Controller, Get, HttpCode, Post, Put } from "@nestjs/common";
import type { z } from "zod";
import { AdminSampleWorkInputSchema, type AdminSampleWork, type SampleWorkView, type WorksRemixResponse } from "@actiwave/api";
import { CurrentUser, type AuthUser } from "../../common/decorators/current-user.decorator";
import { ZodValidationPipe } from "../../common/pipes/zod-validation.pipe";
import { SampleWorkService } from "./sample-work.service";

/** 新手示例作品(ADR-093) */
@Controller("creator/sample")
export class SampleWorkController {
  constructor(private readonly sample: SampleWorkService) {}

  @Get()
  async view(@CurrentUser() user: AuthUser): Promise<SampleWorkView> {
    return { work: await this.sample.view(user) };
  }

  @Post("open")
  @HttpCode(200)
  open(@CurrentUser() user: AuthUser): Promise<WorksRemixResponse> {
    return this.sample.open(user);
  }
}

@Controller("admin/sample")
export class SampleWorkAdminController {
  constructor(private readonly sample: SampleWorkService) {}

  @Get()
  view(): Promise<AdminSampleWork> {
    return this.sample.adminView();
  }

  @Put()
  set(@Body(new ZodValidationPipe(AdminSampleWorkInputSchema)) body: z.output<typeof AdminSampleWorkInputSchema>): Promise<AdminSampleWork> {
    return this.sample.set(body.projectId);
  }
}

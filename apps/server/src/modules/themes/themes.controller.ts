/**
 * 作品主题(ADR-053 T7):AI 生成(/api/creator/projects/:id/ai/theme)与我的预设(/api/creator/theme-presets)。
 * 静态路径 ai/theme 优先于 LlmSkillController 的 ai/:skill(find-my-way 静态段优先)。
 */
import { Body, Controller, Delete, Get, HttpCode, Param, Post } from "@nestjs/common";
import { z } from "zod";
import { ThemeGenerateSchema, ThemePresetCreateSchema, type ThemePresetCreateInput } from "@actiwave/api";
import { CurrentUser, type AuthUser } from "../../common/decorators/current-user.decorator";
import { ZodValidationPipe } from "../../common/pipes/zod-validation.pipe";
import { ThemesService } from "./themes.service";

@Controller("creator")
export class ThemesController {
  constructor(private readonly themes: ThemesService) {}

  @Post("projects/:id/ai/theme")
  @HttpCode(200)
  generate(
    @CurrentUser() user: AuthUser,
    @Param("id", new ZodValidationPipe(z.uuid())) projectId: string,
    @Body(new ZodValidationPipe(ThemeGenerateSchema)) input: z.output<typeof ThemeGenerateSchema>,
  ) {
    return this.themes.generate(user, projectId, input);
  }

  @Get("theme-presets")
  list(@CurrentUser() user: AuthUser) {
    return this.themes.listPresets(user);
  }

  @Post("theme-presets")
  create(@CurrentUser() user: AuthUser, @Body(new ZodValidationPipe(ThemePresetCreateSchema)) input: ThemePresetCreateInput) {
    return this.themes.createPreset(user, input);
  }

  @Delete("theme-presets/:presetId")
  remove(@CurrentUser() user: AuthUser, @Param("presetId", new ZodValidationPipe(z.uuid())) presetId: string) {
    return this.themes.deletePreset(user, presetId);
  }
}

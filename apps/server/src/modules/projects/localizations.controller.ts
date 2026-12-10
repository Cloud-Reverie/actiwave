import { Body, Controller, Get, HttpCode, Param, Post, Put } from "@nestjs/common";
import { z } from "zod";
import {
  LocalizationAiRequestSchema,
  LocalizationSaveSchema,
  LocalizationVoiceRequestSchema,
  type LocalizationAiRequest,
  type LocalizationAiResult,
  type LocalizationSaveInput,
  type LocalizationSaveResult,
  type LocalizationView,
  type LocalizationVoiceRequest,
  type LocalizationVoiceResult,
  type LocalizationVoiceSettleResult,
} from "@actiwave/api";
import { LangCode } from "@actiwave/dsl";
import { CurrentUser, type AuthUser } from "../../common/decorators/current-user.decorator";
import { ZodValidationPipe } from "../../common/pipes/zod-validation.pipe";
import { LocalizationsService } from "./localizations.service";

/**
 * 创作端 · 作品内容多语言(ADR-074):/api/creator/projects/:id/localizations/:lang。
 * 授权同作品接口(creator 层路径规则);非作者一律 404。
 */
@Controller("creator/projects")
export class LocalizationsController {
  constructor(private readonly localizations: LocalizationsService) {}

  @Get(":id/localizations/:lang")
  get(
    @CurrentUser() user: AuthUser,
    @Param("id", new ZodValidationPipe(z.uuid())) id: string,
    @Param("lang", new ZodValidationPipe(LangCode)) lang: string,
  ): Promise<LocalizationView> {
    return this.localizations.get(user, id, lang);
  }

  @Put(":id/localizations/:lang")
  save(
    @CurrentUser() user: AuthUser,
    @Param("id", new ZodValidationPipe(z.uuid())) id: string,
    @Param("lang", new ZodValidationPipe(LangCode)) lang: string,
    @Body(new ZodValidationPipe(LocalizationSaveSchema)) input: LocalizationSaveInput,
  ): Promise<LocalizationSaveResult> {
    return this.localizations.save(user, id, lang, input);
  }

  /** AI 翻译下一批并存下(ADR-074 第 2 期);创作端反复调用直到 remaining 为 0 */
  @Post(":id/localizations/:lang/ai")
  @HttpCode(200)
  aiTranslate(
    @CurrentUser() user: AuthUser,
    @Param("id", new ZodValidationPipe(z.uuid())) id: string,
    @Param("lang", new ZodValidationPipe(LangCode)) lang: string,
    @Body(new ZodValidationPipe(LocalizationAiRequestSchema.default({}))) input: LocalizationAiRequest,
  ): Promise<LocalizationAiResult> {
    return this.localizations.aiTranslate(user, id, lang, input?.keys);
  }

  /** 按句生成译文配音(ADR-074 第 4 期),整批受理 */
  @Post(":id/localizations/:lang/voices")
  @HttpCode(200)
  generateVoices(
    @CurrentUser() user: AuthUser,
    @Param("id", new ZodValidationPipe(z.uuid())) id: string,
    @Param("lang", new ZodValidationPipe(LangCode)) lang: string,
    @Body(new ZodValidationPipe(LocalizationVoiceRequestSchema)) input: LocalizationVoiceRequest,
  ): Promise<LocalizationVoiceResult> {
    return this.localizations.generateVoices(user, id, lang, input.keys);
  }

  /** 生成好的译文配音收进作品 */
  @Post(":id/localizations/:lang/voices/settle")
  @HttpCode(200)
  settleVoices(
    @CurrentUser() user: AuthUser,
    @Param("id", new ZodValidationPipe(z.uuid())) id: string,
    @Param("lang", new ZodValidationPipe(LangCode)) lang: string,
  ): Promise<LocalizationVoiceSettleResult> {
    return this.localizations.settleVoices(user, id, lang);
  }
}

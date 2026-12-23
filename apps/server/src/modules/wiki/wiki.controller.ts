import { Body, Controller, Get, Param, Patch, Query, Req } from "@nestjs/common";
import { z } from "zod";
import { WikiQuestionPatchSchema, WikiQuestionQuerySchema, type WikiFactsDto, type WikiQuestion, type WikiQuestionPage } from "@actiwave/api";
import { Public } from "../../common/decorators/public.decorator";
import { ZodValidationPipe } from "../../common/pipes/zod-validation.pipe";
import { WikiQuestions } from "./wiki-questions";
import { WikiService } from "./wiki.service";

/** 凌波 Wiki(ADR-093):文章在网页包里,这里只给会变的数字 */
@Controller("wiki")
export class WikiController {
  constructor(private readonly wiki: WikiService) {}

  /** 不登录也能看 Wiki;带着登录令牌来时,数字按这个账号的套餐给 */
  @Public()
  @Get("facts")
  facts(@Req() req: { user?: { id: string } }): Promise<WikiFactsDto> {
    return this.wiki.facts(req.user?.id ?? null);
  }
}

@Controller("admin/wiki")
export class WikiAdminController {
  constructor(private readonly questions: WikiQuestions) {}

  @Get("questions")
  list(@Query(new ZodValidationPipe(WikiQuestionQuerySchema)) q: z.output<typeof WikiQuestionQuerySchema>): Promise<WikiQuestionPage> {
    return this.questions.list(q);
  }

  @Patch("questions/:id")
  handle(
    @Param("id", new ZodValidationPipe(z.uuid())) id: string,
    @Body(new ZodValidationPipe(WikiQuestionPatchSchema)) body: z.output<typeof WikiQuestionPatchSchema>,
  ): Promise<WikiQuestion> {
    return this.questions.setHandled(id, body.handled);
  }
}
